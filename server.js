import express from "express";
import dotenv from "dotenv";
dotenv.config();

// Handle unhandled promise rejections to prevent server from crashing
process.on('unhandledRejection', (reason, promise) => {
    console.error('Unhandled Rejection at:', promise, 'reason:', reason);
});

process.on('uncaughtException', (error) => {
    console.error('Uncaught Exception:', error);
});

import runRoute from "./api/run.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createConnection } from "@tontoko/fast-playwright-mcp";
import playwright from "playwright";
import { Browserbase } from "@browserbasehq/sdk";

// Start MCP Server
async function startMCPServer() {
    try {
        // Check for required environment variables
        if (!process.env.BROWSERBASE_API_KEY) {
            console.warn("⚠️  BROWSERBASE_API_KEY not found. MCP server will not start.");
            console.warn("   Set BROWSERBASE_API_KEY in your .env file to enable browser automation.");
            return;
        }

        if (!process.env.BROWSERBASE_PROJECT_ID) {
            console.warn("⚠️  BROWSERBASE_PROJECT_ID not found. MCP server will not start.");
            console.warn("   Set BROWSERBASE_PROJECT_ID in your .env file to enable browser automation.");
            return;
        }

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

        // Get or create a browser context
        const contexts = browser.contexts();
        let browserContext = contexts.length > 0 ? contexts[0] : await browser.newContext();

        // Create MCP server with browser context getter
        console.log("Creating MCP server connection...");
        const mcpServer = await createConnection({}, async () => {
            // Return the browser context
            return browserContext;
        });
        console.log("MCP server connection created successfully");

        // Set up Express app for MCP HTTP transport
        const mcpApp = express();
        mcpApp.use(express.json());

        mcpApp.post("/mcp", async (req, res) => {
            try {
                const transport = new StreamableHTTPServerTransport({
                    sessionIdGenerator: undefined,
                    enableJsonResponse: true
                });

                res.on('close', () => {
                    transport.close();
                });

                await mcpServer.connect(transport);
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

        const mcpPort = 4000;
        await new Promise((resolve, reject) => {
            mcpApp.listen(mcpPort, () => {
                console.log("MCP server running → http://localhost:4000/mcp");
                resolve();
            }).on('error', error => {
                console.error('MCP Server error:', error);
                reject(error);
            });
        });
    } catch (error) {
        console.error('Failed to start MCP server:', error);
    }
}

// Start main Express server
const app = express();

app.get("/", (req, res) => {
    res.send("Hello World");
});

app.use(express.json());
app.use("/api", runRoute);

const server = app.listen(9000, () => {
    console.log("Express server running → http://localhost:9000");
    console.log("Press Ctrl+C to stop the server");
});

// Handle server errors
server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
        console.error('Port 9000 is already in use. Please stop the other server or use a different port.');
    } else {
        console.error('Server error:', error);
    }
});

// Keep the process alive
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

// Start MCP server
startMCPServer();
