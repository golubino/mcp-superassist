/** ChatGPT-specific bridge note. */
export const chatgptInstructions = `
ChatGPT bridge behavior:
- The browser extension watches the visible assistant response for the JSONL block.
- It executes that single MCP call, then sends the result back as <function_result call_id="...">...</function_result>.
- After emitting a call, stop and wait for that result before continuing.
- Do not fabricate a result and do not place tool-call JSONL inside hidden reasoning.
`;
