import { Server } from "@modelcontextprotocol/sdk/server";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { PlaywrightTool } from "fast-playwright-mcp";
import playwright from "playwright";
import { Browserbase } from "@browserbasehq/sdk";
import express from "express";
import dotenv from "dotenv";
dotenv.config();

async function startMCPServer() {
    const server = new Server({
        name: "browser-base-mcp-server",
        version: "1.0.0"
    });

    console.log("Starting Browserbase session...");

    // Connect to Browserbase
    const bb = new Browserbase({
        apiKey: process.env.BROWSERBASE_API_KEY,
    });

    const session = await bb.sessions.create({
        projectId: process.env.BROWSERBASE_PROJECT_ID,
        keepAlive: true,
        browserSettings: { headless: false } // visible browser for learning
    });

    console.log("Browserbase session created:", session.id);

    const browser = await playwright.chromium.connect(session.connectUrl);

    // Register Playwright tool for MCP
    server.addTool("browser", new PlaywrightTool({ browser }));

    // Set up Express app for HTTP transport
    const app = express();
    app.use(express.json());

    app.post("/mcp", async (req, res) => {
        try {
            const transport = new StreamableHTTPServerTransport({
                sessionIdGenerator: undefined,
                enableJsonResponse: true
            });

            res.on('close', () => {
                transport.close();
            });

            await server.connect(transport);
            await transport.handleRequest(req, res, req.body);
        } catch (error) {
            console.error('Error handling MCP request:', error);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: {
                        code: -32603,
                        message: 'Internal server error'
                    },
                    id: null
                });
            }
        }
    });

    const port = 4000;
    app.listen(port, () => {
        console.log("MCP server running → http://localhost:4000/mcp");
    }).on('error', error => {
        console.error('MCP Server error:', error);
        process.exit(1);
    });
}

startMCPServer();
