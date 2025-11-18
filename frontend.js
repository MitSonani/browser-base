import express from "express";
import { OpenAI } from "openai";
import { Client } from "@modelcontextprotocol/sdk/client";

const router = express.Router();

// connect to your local MCP server
const mcpClient = new Client({
    serverAddress: "http://localhost:4000"
});

const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY,
});

router.post("/run", async (req, res) => {
    const { prompt } = req.body;

    try {
        const messages = [
            { role: "system", content: "You can use browser tools to control the browser." },
            { role: "user", content: prompt }
        ];

        // Send prompt to OpenAI with available tools
        const completion = await openai.chat.completions.create({
            model: "gpt-4.1",
            messages,
            tools: mcpClient.getRegisteredTools()
        });

        const choice = completion.choices[0];

        // If model decides to call a tool
        if (choice.finish_reason === "tool_calls") {
            const call = choice.message.tool_calls[0];

            const result = await mcpClient.callTool(call);

            return res.json({
                type: "tool_result",
                result
            });
        }

        // Otherwise normal text response
        res.json({
            type: "text",
            output: choice.message.content,
        });

    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

export default router;
