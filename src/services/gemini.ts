import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export async function getCodeCompletion(code: string, context: string) {
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.1-pro-preview",
      contents: `You are an expert programmer. Provide a code completion for the following code snippet. 
Return ONLY the code that should be appended to the current position. Do not include markdown blocks.
Context: ${context}
Code:
${code}`,
      config: {
        temperature: 0.2,
      }
    });
    return response.text.trim();
  } catch (error) {
    console.error("Gemini Completion Error:", error);
    return "";
  }
}

const tools = [{
  functionDeclarations: [
    {
      name: "create_or_update_file",
      description: "Creates or updates a file in the workspace.",
      parameters: {
        type: "OBJECT",
        properties: {
          filename: { type: "STRING", description: "The name of the file to create or update (e.g. index.js)" },
          content: { type: "STRING", description: "The entire content of the file" }
        },
        required: ["filename", "content"]
      }
    },
    {
      name: "delete_file",
      description: "Deletes a file or folder from the workspace.",
      parameters: {
        type: "OBJECT",
        properties: {
          path: { type: "STRING", description: "The path of the file or folder to delete" }
        },
        required: ["path"]
      }
    },
    {
      name: "create_folder",
      description: "Creates a new folder in the workspace.",
      parameters: {
        type: "OBJECT",
        properties: {
          path: { type: "STRING", description: "The path of the folder to create" }
        },
        required: ["path"]
      }
    }
  ]
}];

export async function chatWithGemini(
  messages: { role: 'user' | 'model'; text: string }[],
  onWorkspaceChange?: () => void
) {
  // Correctly initialize chat with history
  const history = messages.slice(0, -1).map(m => ({
    role: m.role,
    parts: [{ text: m.text }]
  }));

  const chat = (ai as any).chats.create({
    model: "gemini-3.1-pro-preview",
    history: history,
    config: {
      systemInstruction: "You are a mobile-cloud IDE assistant. You have access to the user's workspace. You MUST use 'create_or_update_file' tool to actually create, write, or edit files when the user asks you to write code or create a file. Use markdown for code blocks if you are explaining. But always prioritize calling the tool to automate the work.",
      tools: tools
    }
  });

  const lastMessage = messages[messages.length - 1].text;
  let response = await chat.sendMessage({
    message: lastMessage,
  });

  while (response.functionCalls && response.functionCalls.length > 0) {
    const call = response.functionCalls[0];
    let result: any = {};
    const args = call.args as any;

    try {
      if (call.name === "create_or_update_file") {
        const res = await fetch("/api/files", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ filename: args.filename, content: args.content }),
        });
        result = await res.json();
        if (onWorkspaceChange) onWorkspaceChange();
      } else if (call.name === "create_folder") {
        const res = await fetch("/api/folders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: args.path }),
        });
        result = await res.json();
        if (onWorkspaceChange) onWorkspaceChange();
      } else if (call.name === "delete_file") {
        const res = await fetch(`/api/files?path=${encodeURIComponent(args.path || args.filename)}`, {
          method: "DELETE"
        });
        result = await res.json();
        if (onWorkspaceChange) onWorkspaceChange();
      }
    } catch (e: any) {
        result = { error: e.message };
    }

    response = await chat.sendMessage({
      message: [{
        functionResponse: {
          name: call.name,
          response: result
        }
      }]
    });
  }

  return response.text;
}
