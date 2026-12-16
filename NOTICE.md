# Notice

OpenSkydive is an independent open-source project. It is not affiliated with, endorsed by or
connected to OpenAI. "Skydive", "ChatGPT" and "Codex" are trademarks of their respective owners.
The name is used only to describe the interaction style this project explores; the code, design
and assets here are original.

The macOS executor drives the computer-use runtime that ships inside the ChatGPT desktop app
installed on your machine. OpenSkydive starts that runtime in place, with the app's own Node, and
talks to it over MCP; it adds one module of its own (`src/executor/trusted/sky-service.mjs`) that
forwards to the app's service and ends each turn. That runtime and its instructions stay under
OpenAI's terms; this repository does not include, modify or redistribute any part of it.
