import express from "express";
import { OpenAI } from "openai";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const router = express.Router();

// Connect to the MCP server (lazy initialization)
let mcpClient = null;
let mcpClientConnected = false;

async function getMCPClient() {
    if (!mcpClient) {
        mcpClient = new Client({
            name: "browser-base-client",
            version: "1.0.0"
        });
    }
    if (!mcpClientConnected) {
        // Try to connect with retries
        const maxRetries = 30;
        const delay = 500;
        let lastError = null;

        for (let i = 0; i < maxRetries; i++) {
            try {
                console.log(`Attempting to connect to MCP server (attempt ${i + 1}/${maxRetries})...`);
                const transport = new StreamableHTTPClientTransport(new URL("http://localhost:4000/mcp"));
                await mcpClient.connect(transport);
                mcpClientConnected = true;
                console.log("MCP client connected successfully");
                return mcpClient;
            } catch (error) {
                lastError = error;
                // If it's a connection error, retry
                if (error.message?.includes('ECONNREFUSED') ||
                    error.message?.includes('fetch failed') ||
                    error.cause?.code === 'ECONNREFUSED') {
                    if (i < maxRetries - 1) {
                        await new Promise(resolve => setTimeout(resolve, delay));
                        continue;
                    }
                } else {
                    // If it's a different error, throw immediately
                    throw error;
                }
            }
        }

        // If we exhausted all retries
        throw new Error(`MCP server is not available after ${maxRetries} attempts. Please ensure the MCP server has started. Last error: ${lastError?.message || 'Unknown error'}`);
    }
    return mcpClient;
}

// Convert MCP tools to OpenAI format
function convertMCPToolsToOpenAI(mcpTools) {
    return mcpTools.map(tool => ({
        type: "function",
        function: {
            name: tool.name,
            description: tool.description || "",
            parameters: tool.inputSchema || {}
        }
    }));
}

// Get OpenAI client (lazy initialization to ensure env vars are loaded)
function getOpenAIClient() {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        throw new Error("OPENAI_API_KEY environment variable is not set");
    }
    return new OpenAI({ apiKey });
}

router.post("/run", async (req, res) => {
    const { prompt } = req.body;

    try {
        const openai = getOpenAIClient();

        const messages = [
            { role: "system", content: "You can use browser tools to control a Browserbase browser." },
            { role: "user", content: prompt }
        ];

        const client = await getMCPClient();

        // Get tools from MCP server and convert to OpenAI format
        const mcpToolsResponse = await client.listTools();
        // Handle both { tools: [...] } and direct array responses
        const mcpTools = mcpToolsResponse.tools || mcpToolsResponse || [];
        const openAITools = convertMCPToolsToOpenAI(mcpTools);

        const completion = await openai.chat.completions.create({
            model: "gpt-4.1",
            messages,
            tools: openAITools
        });

        const choice = completion.choices[0];

        if (choice.finish_reason === "tool_calls") {
            const toolCall = choice.message.tool_calls[0];

            // Convert OpenAI tool call format to MCP format
            const mcpToolCall = {
                name: toolCall.function.name,
                arguments: JSON.parse(toolCall.function.arguments || "{}")
            };

            const result = await client.callTool(mcpToolCall);

            return res.json({
                success: true,
                tool: toolCall.function.name,
                result
            });
        }

        return res.json({
            success: true,
            output: choice.message.content
        });

    } catch (err) {
        console.error('Error in /api/run:', err);

        // Provide more helpful error messages
        if (err.message.includes('ECONNREFUSED') || err.message.includes('fetch failed')) {
            res.status(503).json({
                error: 'MCP server is not available. It may still be starting up. Please try again in a few seconds.',
                details: err.message
            });
        } else if (err.message.includes('MCP server is not available')) {
            res.status(503).json({
                error: err.message,
                details: 'The MCP server may still be initializing. Please wait a moment and try again.'
            });
        } else {
            res.status(500).json({ error: err.message });
        }
    }
});

export default router;
