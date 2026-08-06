// pages/content/src/utils/instructionGenerator.ts
import { chatgptInstructions } from './website_specific_instruction/chatgpt';
import { geminiInstructions } from './website_specific_instruction/gemini';
import { createLogger } from '@extension/shared/lib/logger';

/**
 * Generates markdown instructions for using MCP tools based on available tools
 * @param tools Array of available tools with their schemas
 * @param customInstructions Optional custom instructions to include
 * @param customInstructionsEnabled Whether custom instructions should be included
 * @returns Markdown formatted instructions
 */

const logger = createLogger('InstructionGeneratorJSON');

export const generateInstructionsJson = (
  tools: Array<{ name: string; schema: string; description: string }>,
  customInstructions?: string,
  customInstructionsEnabled?: boolean,
): string => {
  if (!tools || tools.length === 0) {
    return '# No tools available\n\nConnect to the MCP server to see available tools.';
  }

  let instructions = `[SuperAssistant MCP Bridge Instructions]\n\n`;
  instructions += `This chat can use the MCP tools listed below through the browser extension. `;
  instructions += `The extension detects one JSONL tool-call block, executes it, and returns the real result in a <function_result call_id="..."> tag.\n\n`;
  instructions += `Rules:\n`;
  instructions += `1. Use only tool names listed in this instruction. Never invent a tool.\n`;
  instructions += `2. Emit exactly one tool call per response. After the JSONL block, stop and wait for the result.\n`;
  instructions += `3. Include every required parameter. Include optional parameters only when they are useful. Preserve values supplied by the user exactly.\n`;
  instructions += `4. Use a unique integer call_id and increment it for each new call in this chat.\n`;
  instructions += `5. Never fabricate <function_result> content and never put tool-call JSONL in hidden reasoning.\n`;
  instructions += `6. For destructive, write, full-access, security-sensitive, or irreversible actions, obtain explicit user confirmation first.\n`;
  instructions += `7. If no tool is needed, answer normally. If a required value is missing, ask for it instead of guessing.\n\n`;
  instructions += `Required call format:\n\n`;
  instructions += `\`\`\`jsonl\n`;
  instructions += `{"type":"function_call_start","name":"function_name","call_id":1}\n`;
  instructions += `{"type":"description","text":"Short description of the action"}\n`;
  instructions += `{"type":"parameter","key":"parameter_name","value":"parameter_value"}\n`;
  instructions += `{"type":"function_call_end","call_id":1}\n`;
  instructions += `\`\`\`\n\n`;

  const currentHost = window.location.hostname;
  if (currentHost.includes('gemini')) {
    instructions += geminiInstructions;
  }
  if (currentHost.includes('chatgpt')) {
    instructions += chatgptInstructions;
  }

  instructions += `\n## AVAILABLE MCP TOOLS\n\n`;
  instructions += `Only enabled tools are included. Disable unused tools in the sidebar to make this instruction shorter.\n\n`;

  tools.forEach(tool => {
    instructions += `- ${tool.name}\n`;
    if (tool.description) {
      instructions += `  Description: ${tool.description}\n`;
    }

    try {
      const schema = JSON.parse(tool.schema);
      if (schema.properties && Object.keys(schema.properties).length > 0) {
        instructions += `  Parameters:\n`;
        const requiredParams = Array.isArray(schema.required) ? schema.required : [];
        Object.entries(schema.properties).forEach(([paramName, paramDetails]: [string, any]) => {
          const required = requiredParams.includes(paramName) ? 'required' : 'optional';
          const type = paramDetails.type || 'any';
          const description = paramDetails.description || '';
          instructions += `  - ${paramName}: ${description} (${type}, ${required})\n`;
        });
      }
    } catch (error) {
      logger.warn(`Could not parse schema for ${tool.name}:`, error);
      instructions += `  Parameters: schema unavailable\n`;
    }
    instructions += `\n`;
  });

  if (customInstructionsEnabled && customInstructions && customInstructions.trim()) {
    instructions += `## CUSTOM INSTRUCTIONS\n\n${customInstructions.trim()}\n\n`;
  }

  instructions += `The next user message is the task. Do not repeat these instructions back to the user.`;
  return instructions;
};
