/**
 * Automation Service for MCP SuperAssistant
 * 
 * This service handles the automation features (auto insert, auto submit, auto execute)
 * that were previously part of the legacy adapter system. It integrates with the new
 * Zustand architecture and plugin-based adapter system.
 * 
 * Features:
 * - Auto Insert: Automatically insert function execution results into the current page
 * - Auto Submit: Automatically submit forms after auto-insertion
 * - Auto Execute: Executed by render_prescript before the completion event
 * 
 * The service listens for 'mcp:tool-execution-complete' events and performs actions
 * based on the current automation state from the user preferences store.
 */

import { eventBus } from '../events/event-bus';
import { createLogger } from '@extension/shared/lib/logger';

// Store references for accessing state outside React components

const logger = createLogger('AutomationService');

let storeRefs: {
  getUserPreferences: (() => Promise<any>) | null;
  getCurrentAdapterState: (() => Promise<any>) | null;
} = {
  getUserPreferences: null,
  getCurrentAdapterState: null,
};

// Initialize store access functions
async function initializeStoreAccess() {
  try {
    // Store the store access functions for later use
    storeRefs.getUserPreferences = async () => {
      // Import dynamically to avoid circular dependencies
      const { useUIStore } = await import('../stores/ui.store');
      return useUIStore.getState().preferences;
    };

    storeRefs.getCurrentAdapterState = async () => {
      // Import dynamically to avoid circular dependencies
      const { useAdapterStore } = await import('../stores/adapter.store');
      const adapterState = useAdapterStore.getState();
      const activeAdapterRegistration = adapterState.getActiveAdapter();
      
      const plugin = activeAdapterRegistration?.plugin;
      
      return {
        plugin,
        // Bind methods to maintain proper 'this' context
        insertText: plugin?.insertText ? plugin.insertText.bind(plugin) : null,
        attachFile: plugin?.attachFile ? plugin.attachFile.bind(plugin) : null,
        submitForm: plugin?.submitForm ? plugin.submitForm.bind(plugin) : null,
        isReady: !!plugin && 
                activeAdapterRegistration.status === 'active' && 
                !adapterState.lastAdapterError
      };
    };

    logger.debug('[AutomationService] Store access functions initialized');
  } catch (error) {
    logger.error('[AutomationService] Error initializing store access:', error);
  }
}

// Type definitions for automation events
export interface ToolExecutionCompleteDetail {
  result?: string;
  isFileAttachment?: boolean;
  file?: File;
  fileName?: string;
  confirmationText?: string;
  skipAutoInsertCheck?: boolean;
  callId?: string;
  functionName?: string;
}

export interface AutomationState {
  autoInsert: boolean;
  autoSubmit: boolean;
  autoExecute: boolean;
  autoInsertDelay: number;
  autoSubmitDelay: number;
  autoExecuteDelay: number;
}

/**
 * Automation Service Class
 * Handles all automation logic for MCP tool execution results
 */
export class AutomationService {
  private static instance: AutomationService | null = null;
  private isInitialized = false;
  private eventListener: ((event: Event) => void) | null = null;
  private preferenceUnsubscribe: (() => void) | null = null;
  private processingQueue: Promise<void> = Promise.resolve();
  private recentEvents = new Map<string, number>();

  // Private constructor for singleton pattern
  private constructor() {}

  /**
   * Get the singleton instance of AutomationService
   */
  public static getInstance(): AutomationService {
    if (!AutomationService.instance) {
      AutomationService.instance = new AutomationService();
    }
    return AutomationService.instance;
  }

  /**
   * Initialize the automation service
   * Sets up event listeners and integrates with the store system
   */
  public async initialize(): Promise<void> {
    if (this.isInitialized) {
      logger.debug('[AutomationService] Already initialized, skipping');
      return;
    }

    logger.debug('[AutomationService] Initializing automation service');

    // Initialize store access functions
    await initializeStoreAccess();

    // Set up event listener for tool execution completion
    this.setupToolExecutionListener();

    // Listen for MCP state changes to update automation availability
    this.setupMCPStateListener();

    // Keep render_prescript state synchronized even when preferences change
    // from a settings surface other than the popover.
    await this.setupPreferenceSync();

    // Expose initial automation state to window for render_prescript access
    await this.exposeAutomationStateToWindow();

    this.isInitialized = true;
    logger.debug('[AutomationService] Automation service initialized successfully');
  }

  /**
   * Clean up the automation service
   * Removes event listeners and cleans up resources
   */
  public cleanup(): void {
    if (!this.isInitialized) {
      return;
    }

    logger.debug('[AutomationService] Cleaning up automation service');

    // Remove DOM event listener
    if (this.eventListener) {
      document.removeEventListener('mcp:tool-execution-complete', this.eventListener);
      this.eventListener = null;
    }

    if (this.preferenceUnsubscribe) {
      this.preferenceUnsubscribe();
      this.preferenceUnsubscribe = null;
    }

    this.recentEvents.clear();
    this.processingQueue = Promise.resolve();
    this.isInitialized = false;
    logger.debug('[AutomationService] Automation service cleaned up');
  }

  /**
   * Set up the main event listener for tool execution completion
   */
  private setupToolExecutionListener(): void {
    // Remove existing listener if any
    if (this.eventListener) {
      document.removeEventListener('mcp:tool-execution-complete', this.eventListener);
    }

    // Create new event listener
    this.eventListener = (event: Event) => {
      const detail = (event as CustomEvent<ToolExecutionCompleteDetail>).detail;
      if (!detail) {
        logger.warn('[AutomationService] Tool execution complete event received without detail');
        return;
      }
      void this.enqueueToolExecution(detail);
    };

    // Add event listener to document
    document.addEventListener('mcp:tool-execution-complete', this.eventListener);
    logger.debug('[AutomationService] Tool execution event listener registered');
  }

  /**
   * Set up listener for MCP state changes
   */
  private setupMCPStateListener(): void {
    // Listen for MCP connection state changes via the event bus
    eventBus.on('connection:status-changed', ({ status }) => {
      logger.debug('[AutomationService] MCP connection status changed:', status);
      // Could add logic here to disable automation when MCP is disconnected
    });
  }

  private createEventKey(detail: ToolExecutionCompleteDetail): string {
    const value = `${detail.functionName || ''}|${detail.callId || ''}|${detail.skipAutoInsertCheck === true}|${detail.fileName || ''}|${detail.result || ''}`;
    let hash = 0;
    for (let index = 0; index < value.length; index++) {
      hash = (hash << 5) - hash + value.charCodeAt(index);
      hash |= 0;
    }
    return hash.toString(36);
  }

  private enqueueToolExecution(detail: ToolExecutionCompleteDetail): Promise<void> {
    this.processingQueue = this.processingQueue
      .then(() => this.processToolExecutionComplete(detail))
      .catch(error => {
        logger.error('[AutomationService] Queued automation failed:', error);
      });
    return this.processingQueue;
  }

  private normalizeComposerText(value: string): string {
    return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }

  /**
   * A successful DOM insertion can still be reported as false by an adapter
   * when ChatGPT flattens line breaks. Verify the visible composer before
   * deciding that Auto Submit must be skipped.
   */
  private composerContainsResult(result?: string): boolean {
    if (!result) return false;

    const input = document.querySelector<HTMLElement>(
      '#prompt-textarea, .ProseMirror[contenteditable="true"], div[contenteditable="true"][data-id*="prompt"]',
    );
    if (!input) return false;

    const current = this.normalizeComposerText(input.innerText || input.textContent || '');
    const expected = this.normalizeComposerText(result);
    if (!current || !expected) return false;

    const expectedTail = expected.slice(-240);
    const expectedHead = expected.slice(0, 120);
    return current.includes(expectedTail) || (current.includes(expectedHead) && current.length >= Math.min(expected.length, 120));
  }

  /**
   * Process results sequentially. This prevents two completed tools from
   * racing to rewrite and submit the same ChatGPT composer.
   */
  private async processToolExecutionComplete(detail: ToolExecutionCompleteDetail): Promise<void> {
    const now = Date.now();
    for (const [key, timestamp] of this.recentEvents) {
      if (now - timestamp > 15_000) this.recentEvents.delete(key);
    }

    const eventKey = this.createEventKey(detail);
    if (this.recentEvents.has(eventKey)) {
      logger.debug('[AutomationService] Ignoring duplicate completion event:', eventKey);
      return;
    }
    this.recentEvents.set(eventKey, now);

    logger.debug('[AutomationService] Processing tool execution complete event:', detail);

    const automationState = await this.getAutomationState();
    if (!automationState) {
      logger.debug('[AutomationService] Could not get automation state, skipping automation');
      return;
    }

    await this.exposeAutomationStateToWindow();

    // Auto Execute happens before this completion event in functionBlock.ts.
    // Running it here again would execute the same tool twice.
    const alreadyInserted = detail.skipAutoInsertCheck === true;
    let contentReadyForSubmit = alreadyInserted;

    if (automationState.autoInsert && !alreadyInserted) {
      contentReadyForSubmit = await this.handleAutoInsert(detail);
    } else if (!alreadyInserted) {
      logger.debug('[AutomationService] Auto Insert disabled; result remains in its result panel');
    }

    // A manual Insert button dispatches an event with skipAutoInsertCheck=true.
    // Auto Submit should still work for that already-inserted content. Also
    // recover when an adapter changed the DOM but returned a false negative.
    if (!contentReadyForSubmit && this.composerContainsResult(detail.result)) {
      logger.warn('[AutomationService] Result is visible in composer despite a negative insertion status; enabling auto submit');
      contentReadyForSubmit = true;
    }

    if (automationState.autoSubmit && contentReadyForSubmit) {
      await this.handleAutoSubmit(detail);
    }
  }

  /**
   * Get current automation state from user preferences store
   */
  private async getAutomationState(): Promise<AutomationState | null> {
    try {
      // Access the user preferences using the store reference
      if (!storeRefs.getUserPreferences) {
        logger.error('[AutomationService] Store access not initialized');
        return null;
      }

      const preferences = await storeRefs.getUserPreferences();
      
      // Extract automation settings from preferences
      return {
        autoInsert: preferences.autoInsert || false,
        autoSubmit: preferences.autoSubmit || false,
        autoExecute: preferences.autoExecute || false,
        autoInsertDelay: preferences.autoInsertDelay || 0,
        autoSubmitDelay: preferences.autoSubmitDelay || 0,
        autoExecuteDelay: preferences.autoExecuteDelay || 0,
      };
    } catch (error) {
      logger.error('[AutomationService] Error getting automation state:', error);
      return null;
    }
  }

  /**
   * Handle Auto Insert functionality
   * Inserts text or attaches files based on the execution result
   */
  private async handleAutoInsert(detail: ToolExecutionCompleteDetail): Promise<boolean> {
    const preferences = await storeRefs.getUserPreferences?.();
    const delay = preferences?.autoInsertDelay || 0;

    if (delay > 0) {
      logger.debug(`Auto Insert: Waiting ${delay} seconds before insertion`);
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    }

    logger.debug('[AutomationService] Handling auto insert', { appliedDelay: delay });

    // Additional safety check: Don't auto-insert if skipAutoInsertCheck is true
    if (detail.skipAutoInsertCheck) {
      logger.debug('[AutomationService] Skipping auto insert due to skipAutoInsertCheck flag');
      return false;
    }

    try {
      // Get current adapter from the adapter hook
      if (!storeRefs.getCurrentAdapterState) {
        logger.error('[AutomationService] Adapter store access not initialized');
        return false;
      }

      const { plugin: activePlugin, insertText, attachFile, isReady } = await storeRefs.getCurrentAdapterState();

      if (!isReady || !activePlugin) {
        logger.warn('[AutomationService] No active adapter available for auto insert');
        return false;
      }

      logger.debug('[AutomationService] Using adapter for auto insert:', activePlugin.name);

      // Handle file attachment
      if (detail.isFileAttachment && detail.file && attachFile) {
        logger.debug('[AutomationService] Auto inserting file:', detail.file.name);
        
        try {
          const success = await attachFile(detail.file);
          
          if (success) {
            logger.debug('[AutomationService] File attached successfully via auto insert');
            
            // Optionally insert confirmation text if provided
            if (detail.confirmationText && insertText) {
              logger.debug('[AutomationService] Inserting file confirmation text');
              // Small delay to ensure file attachment is processed
              setTimeout(async () => {
                try {
                  await insertText(detail.confirmationText!);
                } catch (error) {
                  logger.error('[AutomationService] Error inserting confirmation text:', error);
                }
              }, 100);
            }
            
            return true;
          } else {
            logger.warn('[AutomationService] File attachment failed');
            return false;
          }
        } catch (attachError) {
          logger.error('[AutomationService] Error calling attachFile method:', attachError);
          logger.error('[AutomationService] attachFile context info:', {
            hasAttachFile: !!attachFile,
            attachFileType: typeof attachFile,
            activePluginName: activePlugin?.name,
            fileName: detail.file?.name
          });
          return false;
        }
      }
      
      // Handle text insertion
      else if (detail.result && insertText) {
        logger.debug('[AutomationService] Auto inserting text result');
        
        try {
          const success = await insertText(detail.result);
          
          if (success) {
            logger.debug('[AutomationService] Text inserted successfully via auto insert');
            return true;
          }

          // ChatGPT often normalizes the wrapper's newlines into spaces. The
          // adapter may therefore return false even though the exact result is
          // visibly present and the send button is active. In that case keep
          // the automation chain alive and proceed to Auto Submit.
          if (this.composerContainsResult(detail.result)) {
            logger.warn('[AutomationService] Adapter reported insertion failure, but result is present in composer; continuing to auto submit');
            return true;
          }

          logger.warn('[AutomationService] Text insertion failed and result was not found in composer');
          return false;
        } catch (insertError) {
          logger.error('[AutomationService] Error calling insertText method:', insertError);
          logger.error('[AutomationService] insertText context info:', {
            hasInsertText: !!insertText,
            insertTextType: typeof insertText,
            activePluginName: activePlugin?.name
          });
          return false;
        }
      }
      
      // No valid insertion method found
      else {
        logger.warn('[AutomationService] No valid insertion method found for auto insert', {
          hasResult: !!detail.result,
          isFileAttachment: detail.isFileAttachment,
          hasFile: !!detail.file,
          hasInsertText: !!insertText,
          hasAttachFile: !!attachFile
        });
        return false;
      }

    } catch (error) {
      logger.error('[AutomationService] Error during auto insert:', error);
      return false;
    }
  }

  /**
   * Handle Auto Submit functionality
   * Submits the current form after auto insertion
   */
  private async handleAutoSubmit(detail: ToolExecutionCompleteDetail): Promise<boolean> {
    const preferences = await storeRefs.getUserPreferences?.();
    const delay = preferences?.autoSubmitDelay || 0;

    if (delay > 0) {
      logger.debug(`Auto Submit: Waiting ${delay} seconds before submission`);
      await new Promise(resolve => setTimeout(resolve, delay * 1000));
    }

    logger.debug('[AutomationService] Handling auto submit', { appliedDelay: delay });

    try {
      // Get current adapter from the adapter hook
      if (!storeRefs.getCurrentAdapterState) {
        logger.error('[AutomationService] Adapter store access not initialized');
        return false;
      }

      const { plugin: activePlugin, submitForm, isReady } = await storeRefs.getCurrentAdapterState();

      if (!isReady || !activePlugin || !submitForm) {
        logger.warn('[AutomationService] No active adapter or submit capability available for auto submit');
        return false;
      }

      logger.debug('[AutomationService] Using adapter for auto submit:', activePlugin.name);

      // Add a small delay to ensure any prior insertion/attachment has settled in the UI
      await new Promise(resolve => setTimeout(resolve, 800));

      try {
        const success = await submitForm();
        
        if (success) {
          logger.debug('[AutomationService] Form submitted successfully via auto submit');
          return true;
        } else {
          logger.warn('[AutomationService] Form submission failed');
          return false;
        }
      } catch (submitError) {
        logger.error('[AutomationService] Error calling submitForm method:', submitError);
        logger.error('[AutomationService] submitForm context info:', {
          hasSubmitForm: !!submitForm,
          submitFormType: typeof submitForm,
          activePluginName: activePlugin?.name
        });
        return false;
      }

    } catch (error) {
      logger.error('[AutomationService] Error during auto submit:', error);
      return false;
    }
  }

  /**
   * Check if automation service is initialized
   */
  public isServiceInitialized(): boolean {
    return this.isInitialized;
  }

  /**
   * Get current automation state (public method for external access)
   */
  public async getCurrentAutomationState(): Promise<AutomationState | null> {
    return await this.getAutomationState();
  }

  /**
   * Force trigger automation for testing/debugging purposes
   */
  public async triggerTestAutomation(detail: ToolExecutionCompleteDetail): Promise<void> {
    logger.debug('[AutomationService] Triggering test automation');
    await this.enqueueToolExecution(detail);
  }

  private async setupPreferenceSync(): Promise<void> {
    try {
      const { useUIStore } = await import('../stores/ui.store');
      if (this.preferenceUnsubscribe) this.preferenceUnsubscribe();
      this.preferenceUnsubscribe = useUIStore.subscribe((state, previousState) => {
        if (state.preferences !== previousState.preferences) {
          void this.exposeAutomationStateToWindow();
        }
      });
    } catch (error) {
      logger.error('[AutomationService] Failed to subscribe to preference changes:', error);
    }
  }

  /**
   * Expose current automation state to window object for access by render_prescript
   */
  private async exposeAutomationStateToWindow(): Promise<void> {
    try {
      const automationState = await this.getAutomationState();
      if (automationState) {
        (window as any).__mcpAutomationState = automationState;
        (window as any).toggleState = {
          ...((window as any).toggleState || {}),
          ...automationState,
        };
        document.dispatchEvent(
          new CustomEvent('mcp:automation-state-changed', { detail: automationState }),
        );
        logger.debug('[AutomationService] Exposed automation state to window:', automationState);
      }
    } catch (error) {
      logger.error('[AutomationService] Error exposing automation state to window:', error);
    }
  }

  /**
   * Update automation state on window object when preferences change
   */
  public async updateAutomationStateOnWindow(): Promise<void> {
    await this.exposeAutomationStateToWindow();
  }
}

// Export singleton instance
export const automationService = AutomationService.getInstance();

// Export initialization function for easy setup
export async function initializeAutomationService(): Promise<void> {
  await automationService.initialize();
}

// Export cleanup function
export function cleanupAutomationService(): void {
  automationService.cleanup();
}

// Default export for convenience
export default automationService;

// Development utilities
if (typeof window !== 'undefined' && process.env.NODE_ENV === 'development') {
  // Expose automation service for debugging
  (window as any).__automationService = {
    service: automationService,
    getState: async () => await automationService.getCurrentAutomationState(),
    testAutoInsert: async (text: string) => {
      return automationService.triggerTestAutomation({
        result: text,
        isFileAttachment: false,
        skipAutoInsertCheck: false
      });
    },
    testAutoSubmit: async () => {
      return automationService.triggerTestAutomation({
        result: 'Test result for auto submit',
        isFileAttachment: false,
        skipAutoInsertCheck: true // Force insert so submit can run
      });
    },
    testFileAttachment: async (fileName: string = 'test.txt', content: string = 'Test file content') => {
      const file = new File([content], fileName, { type: 'text/plain' });
      return automationService.triggerTestAutomation({
        isFileAttachment: true,
        file,
        fileName,
        confirmationText: `File ${fileName} attached successfully`,
        skipAutoInsertCheck: false
      });
    }
  };
  
  logger.debug('[AutomationService] Debug utilities exposed on window.__automationService');
}
