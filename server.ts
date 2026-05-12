import express from "express";
import { createServer as createViteServer } from "vite";
import fs from "fs/promises";
import path from "path";
import { exec } from "child_process";
import { promisify } from "util";
import multer from "multer";

const execAsync = promisify(exec);

async function startServer() {
  const app = express();
  const PORT = 3000;
  const SANDBOX_DIR = path.join(process.cwd(), "sandbox");

  // Ensure sandbox directory exists
  try {
    await fs.mkdir(SANDBOX_DIR, { recursive: true });
  } catch (err) {
    console.error("Failed to create sandbox directory", err);
  }

  app.use(express.json());

  // Configure multer for file uploads
  const storage = multer.diskStorage({
    destination: async (req, file, cb) => {
      const subPath = req.query.path as string || "";
      const targetDir = path.join(SANDBOX_DIR, subPath);
      try {
        await fs.mkdir(targetDir, { recursive: true });
        cb(null, targetDir);
      } catch (err: any) {
        cb(err, targetDir);
      }
    },
    filename: (req, file, cb) => {
      cb(null, file.originalname);
    }
  });

  const upload = multer({ 
    storage,
    limits: { fileSize: 50 * 1024 * 1024 } // 50MB limit
  });

  // API: List files in sandbox
  app.get("/api/files", async (req, res) => {
    const subPath = (req.query.path as string) || "";
    try {
      const targetDir = path.join(SANDBOX_DIR, subPath);
      // Security: ensure we stay within sandbox
      if (!targetDir.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const files = await fs.readdir(targetDir);
      const fileData = await Promise.all(
        files.map(async (file) => {
          const stats = await fs.stat(path.join(targetDir, file));
          return {
            name: file,
            isDirectory: stats.isDirectory(),
            size: stats.size,
            mtime: stats.mtime,
            path: path.join(subPath, file),
          };
        })
      );
      res.json(fileData);
    } catch (err) {
      res.status(500).json({ error: "Failed to read directory" });
    }
  });

  // API: Get file content
  app.get("/api/files/content", async (req, res) => {
    try {
      const filePath = req.query.path as string;
      if (!filePath) return res.status(400).json({ error: "Path is required" });
      
      const fullPath = path.join(SANDBOX_DIR, filePath);
      if (!fullPath.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const content = await fs.readFile(fullPath, "utf-8");
      res.json({ content });
    } catch (err) {
      res.status(500).json({ error: "Failed to read file" });
    }
  });

  // API: Upload binary file
  app.post("/api/upload", upload.single("file"), (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    res.json({ 
      success: true, 
      filename: req.file.filename,
      path: path.relative(SANDBOX_DIR, req.file.path)
    });
  });

  // API: Save file
  app.post("/api/files", async (req, res) => {
    try {
      const { filename, content } = req.body;
      if (!filename) return res.status(400).json({ error: "Filename is required" });
      
      const fullPath = path.join(SANDBOX_DIR, filename);
      if (!fullPath.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      // Ensure directory exists
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, content);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to save file" });
    }
  });

  // API: Create folder
  app.post("/api/folders", async (req, res) => {
    try {
      const { path: folderPath } = req.body;
      if (!folderPath) return res.status(400).json({ error: "Path is required" });
      
      const fullPath = path.join(SANDBOX_DIR, folderPath);
      if (!fullPath.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      await fs.mkdir(fullPath, { recursive: true });
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to create folder" });
    }
  });

  // API: Delete file or folder
  app.delete("/api/files", async (req, res) => {
    try {
      const filePath = req.query.path as string;
      if (!filePath) return res.status(400).json({ error: "Path is required" });
      
      const fullPath = path.join(SANDBOX_DIR, filePath);
      if (!fullPath.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const stats = await fs.stat(fullPath);
      if (stats.isDirectory()) {
         await fs.rm(fullPath, { recursive: true, force: true });
      } else {
         await fs.unlink(fullPath);
      }
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: "Failed to delete" });
    }
  });

  // API: Execute code
  app.post("/api/execute", async (req, res) => {
    try {
      const { filename } = req.body;
      const filePath = path.join(SANDBOX_DIR, filename);
      
      // Simple guard: only allow .js for now, or use tsx for .ts
      let command = `node ${filePath}`;
      if (filename.endsWith(".ts")) {
        command = `npx tsx ${filePath}`;
      }

      const { stdout, stderr } = await execAsync(command, { timeout: 10000 });
      res.json({ stdout, stderr });
    } catch (err: any) {
      res.json({ 
        stdout: err.stdout || "", 
        stderr: err.stderr || err.message || "Execution failed" 
      });
    }
  });

  // API: Terminal execute command
  app.post("/api/terminal/exec", async (req, res) => {
    try {
      const { command, cwd } = req.body;
      const targetCwd = cwd ? path.join(SANDBOX_DIR, cwd) : SANDBOX_DIR;
      
      // Security: ensure cwd is within sandbox
      if (!targetCwd.startsWith(SANDBOX_DIR)) {
        return res.status(403).json({ error: "Access denied" });
      }

      const { stdout, stderr } = await execAsync(command, { 
        cwd: targetCwd,
        timeout: 30000,
        maxBuffer: 1024 * 1024 // 1MB buffer
      });
      res.json({ stdout, stderr });
    } catch (err: any) {
      res.json({ 
        stdout: err.stdout || "", 
        stderr: err.stderr || err.message || "Execution failed" 
      });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
