/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from "react";
import Editor, { useMonaco } from "@monaco-editor/react";
import { 
  FileCode, 
  Terminal as TerminalIcon, 
  MessageSquare, 
  Files, 
  Play, 
  Plus, 
  Save, 
  ChevronRight,
  Code2,
  Trash2,
  Download,
  Upload,
  AlertCircle,
  X,
  Loader2,
  Settings as SettingsIcon,
  Check,
  FolderPlus,
  Folder,
  ArrowLeft
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Markdown from "react-markdown";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { SandboxFile, ChatMessage } from "./types";
import { getCodeCompletion, chatWithGemini } from "./services/gemini";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface AppSettings {
  theme: string;
  wordWrap: "on" | "off";
  fontSize: number;
  minimap: boolean;
}

const defaultSettings: AppSettings = {
  theme: "high-density",
  wordWrap: "on",
  fontSize: 12,
  minimap: false,
};


export default function App() {
  const [activeTab, setActiveTab] = useState<"files" | "editor" | "terminal" | "chat" | "settings">("editor");
  const [treeData, setTreeData] = useState<Record<string, SandboxFile[]>>({});
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set([""]));
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [output, setOutput] = useState<{ stdout: string; stderr: string }>({ stdout: "", stderr: "" });
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isExecuting, setIsExecuting] = useState(false);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isCompleting, setIsCompleting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isIframe, setIsIframe] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const saved = localStorage.getItem("appSettings");
      return saved ? JSON.parse(saved) : defaultSettings;
    } catch {
      return defaultSettings;
    }
  });

  const [terminalInput, setTerminalInput] = useState("");
  const [commandHistory, setCommandHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);
  const [terminalLines, setTerminalLines] = useState<{ type: 'input' | 'output' | 'error', text: string }[]>([]);
  const [currentTerminalCwd, setCurrentTerminalCwd] = useState("");

  const editorRef = useRef<any>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const terminalScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (terminalScrollRef.current) {
      terminalScrollRef.current.scrollTop = terminalScrollRef.current.scrollHeight;
    }
  }, [terminalLines]);

  useEffect(() => {
    setIsIframe(window.self !== window.top);
  }, []);

  useEffect(() => {
    localStorage.setItem("appSettings", JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    fetchFolder("");
    setChatMessages([{
      role: 'model',
      text: "👋 Welcome to **Gemini Code Studio**! I'm your AI coding assistant. \n\nYou can write code in the **Code** tab, run it in **Exec**, and ask me anything here. I can also help you fix errors or autocomplete your code with the ✨ button in the editor.",
      timestamp: Date.now()
    }]);
  }, []);

  const fetchFolder = async (path: string) => {
    try {
      const res = await fetch(`/api/files?path=${encodeURIComponent(path)}`);
      const data = await res.json();
      setTreeData(prev => ({ ...prev, [path]: data }));
    } catch (err) {
      console.error("Error fetching files", err);
    }
  };

  const toggleFolder = (path: string) => {
    const newExpanded = new Set(expandedFolders);
    if (newExpanded.has(path)) {
      newExpanded.delete(path);
    } else {
      newExpanded.add(path);
      if (!treeData[path]) {
        fetchFolder(path);
      }
    }
    setExpandedFolders(newExpanded);
  };

  const loadFile = async (file: SandboxFile) => {
    if (file.isDirectory) {
      toggleFolder(file.path);
      return;
    }
    try {
      const res = await fetch(`/api/files/content?path=${encodeURIComponent(file.path)}`);
      const data = await res.json();
      setActiveFile(file.path);
      setCode(data.content);
      setActiveTab("editor");
    } catch (err) {
      console.error("Error loading file", err);
    }
  };

  const saveFile = async () => {
    if (!activeFile) return;
    setIsSaving(true);
    try {
      await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: activeFile, content: code }),
      });
    } catch (err) {
      console.error("Error saving file", err);
    } finally {
      setTimeout(() => setIsSaving(false), 500);
    }
  };

  const executeCode = async () => {
    if (!activeFile) return;
    setIsExecuting(true);
    setActiveTab("terminal");
    setTerminalLines(prev => [...prev, { type: 'input', text: `run ${activeFile}` }]);
    try {
      const res = await fetch("/api/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: activeFile }),
      });
      const data = await res.json();
      if (data.stdout) setTerminalLines(prev => [...prev, { type: 'output', text: data.stdout }]);
      if (data.stderr) setTerminalLines(prev => [...prev, { type: 'error', text: data.stderr }]);
      setOutput(data);
    } catch (err) {
      console.error("Error executing code", err);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleTerminalSubmit = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!terminalInput.trim()) return;

    const cmd = terminalInput.trim();
    setTerminalLines(prev => [...prev, { type: 'input', text: cmd }]);
    setCommandHistory(prev => [cmd, ...prev.filter(c => c !== cmd)]);
    setHistoryIndex(-1);
    setTerminalInput("");
    setIsExecuting(true);

    try {
      const res = await fetch("/api/terminal/exec", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ command: cmd, cwd: currentTerminalCwd }),
      });
      const data = await res.json();
      if (data.stdout) setTerminalLines(prev => [...prev, { type: 'output', text: data.stdout }]);
      if (data.stderr) setTerminalLines(prev => [...prev, { type: 'error', text: data.stderr }]);
      setOutput(data);
    } catch (err: any) {
      setTerminalLines(prev => [...prev, { type: 'error', text: err.message || "Failed to execute" }]);
    } finally {
      setIsExecuting(false);
    }
  };

  const handleTerminalKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const nextIndex = historyIndex + 1;
      if (nextIndex < commandHistory.length) {
        setHistoryIndex(nextIndex);
        setTerminalInput(commandHistory[nextIndex]);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const prevIndex = historyIndex - 1;
      if (prevIndex >= 0) {
        setHistoryIndex(prevIndex);
        setTerminalInput(commandHistory[prevIndex]);
      } else {
        setHistoryIndex(-1);
        setTerminalInput("");
      }
    } else if (e.key === 'Tab') {
      e.preventDefault();
      // Basic tab completion for files in current directory
      const parts = terminalInput.split(' ');
      const lastPart = parts[parts.length - 1];
      const matchingFiles = (treeData[currentTerminalCwd] || []).filter(f => f.name.startsWith(lastPart));
      if (matchingFiles.length === 1) {
        parts[parts.length - 1] = matchingFiles[0].name;
        setTerminalInput(parts.join(' '));
      }
    }
  };

  const handleCreateFile = async () => {
    const filename = prompt("Enter filename (e.g. index.ts):");
    if (!filename) return;
    const pathPrefix = Array.from(expandedFolders).pop() || ""; // Default to last expanded or root
    const fullPath = pathPrefix ? `${pathPrefix}/${filename}` : filename;
    try {
      await fetch("/api/files", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: fullPath, content: "// New file\n" }),
      });
      fetchFolder(pathPrefix);
      loadFile({ name: filename, path: fullPath, isDirectory: false, size: 0, mtime: "" });
    } catch (err) {
      console.error("Error creating file", err);
    }
  };

  const handleCreateFolder = async () => {
    const foldername = prompt("Enter folder name:");
    if (!foldername) return;
    const pathPrefix = Array.from(expandedFolders).pop() || ""; 
    const fullPath = pathPrefix ? `${pathPrefix}/${foldername}` : foldername;
    try {
      await fetch("/api/folders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: fullPath }),
      });
      fetchFolder(pathPrefix);
    } catch (err) {
      console.error("Error creating folder", err);
    }
  };

  const handleDeleteFile = async (e: React.MouseEvent, file: SandboxFile) => {
    e.stopPropagation();
    if (!confirm(`Are you sure you want to delete ${file.name}?`)) return;
    try {
      await fetch(`/api/files?path=${encodeURIComponent(file.path)}`, { method: "DELETE" });
      const parentPath = file.path.split('/').slice(0, -1).join('/');
      fetchFolder(parentPath);
      if (activeFile === file.path) {
        setActiveFile(null);
        setCode("");
      }
    } catch (err) {
      console.error("Error deleting", err);
    }
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const blob = new Blob([code], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = activeFile;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    uploadFile(file);
  };

  const uploadFile = async (file: File) => {
    setIsUploading(true);
    try {
      const pathPrefix = Array.from(expandedFolders).pop() || "";
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch(`/api/upload?path=${encodeURIComponent(pathPrefix)}`, {
        method: "POST",
        body: formData,
      });

      const data = await res.json();
      if (data.success) {
        fetchFolder(pathPrefix);
        // Only load if it's likely a text file
        const textExtensions = [".ts", ".tsx", ".js", ".jsx", ".json", ".txt", ".md", ".py", ".css", ".html"];
        if (textExtensions.some(ext => file.name.endsWith(ext))) {
          loadFile({ 
            name: file.name, 
            path: data.path, 
            isDirectory: false, 
            size: file.size, 
            mtime: new Date().toISOString() 
          });
        }
      } else {
        throw new Error(data.error || "Upload failed");
      }
    } catch (err) {
      console.error("Upload error", err);
      alert("Failed to upload file: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setIsUploading(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) uploadFile(file);
  };

  const handleChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;

    const userMsg: ChatMessage = { role: "user", text: chatInput, timestamp: Date.now() };
    setChatMessages((prev) => [...prev, userMsg]);
    setChatInput("");
    setIsAiLoading(true);

    try {
      const aiText = await chatWithGemini([...chatMessages, userMsg], () => fetchFolder(""));
      const aiMsg: ChatMessage = { role: "model", text: aiText, timestamp: Date.now() };
      setChatMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      console.error("AI Error", err);
    } finally {
      setIsAiLoading(false);
    }
  };

  const suggestAiFix = async () => {
    if (!output.stderr) return;
    setActiveTab("chat");
    const promptText = `I got an error executing ${activeFile}:\n\n${output.stderr}\n\nHere is my code:\n\`\`\`\n${code}\n\`\`\`\n\nHow do I fix this?`;
    setChatInput(promptText);
  };

  const handleAutocomplete = async () => {
    if (!activeFile || isCompleting) return;
    setIsCompleting(true);
    try {
      const completion = await getCodeCompletion(code, `File: ${activeFile}`);
      if (completion) {
        setCode(prev => prev + completion);
      }
    } catch (err) {
      console.error("Autocomplete Error", err);
    } finally {
      setIsCompleting(false);
    }
  };

  const FileTreeItem = ({ file, level = 0 }: { file: SandboxFile; level?: number }) => {
    const isExpanded = expandedFolders.has(file.path);
    const hasChildren = file.isDirectory;

    return (
      <div className="grid gap-0.5">
        <div
          onClick={() => loadFile(file)}
          style={{ paddingLeft: `${level * 12 + 12}px` }}
          className={cn(
            "flex items-center gap-2 py-1.5 rounded transition-all text-left text-xs group cursor-pointer",
            activeFile === file.path 
              ? "bg-blue-500/10 text-[var(--color-accent)] border-l-2 border-[var(--color-accent)]" 
              : "text-zinc-400 hover:bg-white/5"
          )}
        >
          {file.isDirectory ? (
            <div className="flex items-center gap-1">
              <ChevronRight size={12} className={cn("transition-transform", isExpanded && "rotate-90")} />
              <Folder size={14} className="text-blue-400/80 fill-blue-400/10" />
            </div>
          ) : (
            <FileCode size={14} className={activeFile === file.path ? "text-[var(--color-accent)]" : "text-zinc-600"} />
          )}
          <div className="flex-1 overflow-hidden">
            <p className="truncate font-medium">{file.name}</p>
          </div>
          <div className="flex items-center opacity-0 group-hover:opacity-100 transition-opacity pr-2">
            {!file.isDirectory && (
              <button 
                onClick={(e) => { e.stopPropagation(); handleDownloadFile(); }}
                className="p-1 hover:text-white"
              >
                <Download size={12} />
              </button>
            )}
            <button 
              onClick={(e) => handleDeleteFile(e, file)}
              className="p-1 hover:text-red-400"
            >
              <Trash2 size={12} />
            </button>
          </div>
        </div>
        
        {isExpanded && treeData[file.path] && (
          <div className="grid gap-0.5">
            {treeData[file.path]
              .sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1))
              .map(child => (
                <FileTreeItem key={child.path} file={child} level={level + 1} />
              ))
            }
          </div>
        )}
      </div>
    );
  };

  const renderFiles = () => (
    <div 
      className="p-0 flex flex-col h-full bg-[var(--color-bg-sidebar)]"
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
    >
      <div className="p-4 border-b border-[var(--color-border-ui)] flex items-center justify-between bg-black/20">
        <div className="flex items-center gap-2">
          <Files size={14} className="text-[var(--color-ghost)]" />
          <span className="text-[10px] font-bold text-white uppercase tracking-widest">
            File explorer
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button 
            onClick={() => fileInputRef.current?.click()}
            className="p-1 hover:bg-white/10 rounded transition-colors text-[var(--color-ghost)]"
            title="Upload File"
          >
            <Upload size={14} />
          </button>
          <button 
            onClick={handleCreateFolder}
            className="p-1 hover:bg-white/10 rounded transition-colors text-[var(--color-ghost)]"
            title="New Folder"
          >
            <FolderPlus size={14} />
          </button>
          <button 
            onClick={handleCreateFile}
            className="p-1 hover:bg-white/10 rounded transition-colors text-[var(--color-ghost)]"
            title="New File"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>
      
      <input 
        type="file" 
        ref={fileInputRef} 
        className="hidden" 
        onChange={handleFileUpload}
      />

      <div className="flex-1 overflow-auto py-2 custom-scrollbar">
        {treeData[""] ? (
          <div className="grid gap-0.5 px-2">
            {treeData[""]
              .sort((a, b) => (a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1))
              .map((file) => (
                <FileTreeItem key={file.path} file={file} />
              ))}
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-full text-[var(--color-ghost)] gap-3 opacity-50">
            <Loader2 size={24} className="animate-spin" />
            <p className="text-[10px] uppercase tracking-widest font-bold">Initializing Sandbox...</p>
          </div>
        )}
        
        {isUploading && (
          <div className="flex items-center gap-3 p-3 text-[var(--color-ghost)] border-t border-[var(--color-border-ui)] bg-blue-500/5 mt-2">
            <Loader2 size={12} className="animate-spin" />
            <span className="text-[10px] font-bold uppercase">Uploading assets...</span>
          </div>
        )}
      </div>

      {isIframe && (
        <div className="m-3 p-3 bg-amber-500/10 border border-amber-500/20 rounded-lg flex gap-3 text-[10px] text-amber-200/70">
          <AlertCircle size={16} className="text-amber-400 shrink-0" />
          <p>Safari users: Use the "Open in new tab" icon if the app blocks required security cookies.</p>
        </div>
      )}

      <div className="p-3 border-t border-[var(--color-border-ui)] bg-black/20">
        <div className="flex items-center justify-between mb-2">
           <p className="text-[9px] font-bold text-blue-400 uppercase tracking-widest">Environment</p>
           <div className="w-1.5 h-1.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.5)]"></div>
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[8px] uppercase tracking-tighter">
            <span className="text-zinc-500">Instance</span>
            <span className="text-zinc-300">gemini-sandbox-v4</span>
          </div>
          <div className="flex justify-between text-[8px] uppercase tracking-tighter">
            <span className="text-zinc-500">Runtime</span>
            <span className="text-zinc-300">Node.js 20 LTS</span>
          </div>
        </div>
      </div>
    </div>
  );

  const handleEditorWillMount = (monaco: any) => {
    // Configure TypeScript validation for better real-time linting
    monaco.languages.typescript.typescriptDefaults.setCompilerOptions({
      target: monaco.languages.typescript.ScriptTarget.ESNext,
      allowNonTsExtensions: true,
      moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
      module: monaco.languages.typescript.ModuleKind.CommonJS,
      noEmit: true,
      esModuleInterop: true,
      strict: true,
      jsx: monaco.languages.typescript.JsxEmit.React,
      reactNamespace: "React",
      allowJs: true,
      typeRoots: ["node_modules/@types"]
    });

    monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({
      noSemanticValidation: false,
      noSyntaxValidation: false,
    });

    monaco.editor.defineTheme('high-density', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { background: '1a1a1b' },
        { token: 'comment', foreground: '5f6368', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'f472b6' }, // pink-400
        { token: 'string', foreground: '4ade80' },  // green-400
        { token: 'function', foreground: '60a5fa' }, // blue-400
      ],
      colors: {
        'editor.background': '#1a1a1b',
        'editor.foreground': '#e5e7eb',
        'editorLineNumber.foreground': '#5f6368',
        'editorLineNumber.activeForeground': '#8ab4f8',
        'editor.lineHighlightBackground': '#2e2e3055',
        'editorIndentGuide.background': '#2e2e30',
        'editorIndentGuide.activeBackground': '#5f6368',
      }
    });
  };

  const renderEditor = () => (
    <div className="h-full flex flex-col bg-[var(--color-bg-editor)]">
      <div className="h-10 border-b border-[var(--color-border-ui)] flex items-center px-4 gap-4 bg-black/20">
        <div className="flex items-center gap-2 text-[11px] font-bold text-[var(--color-accent)] border-b border-[var(--color-accent)] h-full px-1">
          <Code2 size={12} />
          {activeFile || "Untitled"}
        </div>
        <div className="flex-1"></div>
        <div className="flex items-center gap-1.5">
          <button 
            onClick={handleAutocomplete}
            disabled={isCompleting}
            className="p-1 text-amber-500/80 hover:text-amber-400 transition-colors disabled:opacity-30"
          >
            {isCompleting ? <Loader2 size={14} className="animate-spin" /> : <span className="text-sm">✨</span>}
          </button>
          <button 
            onClick={saveFile}
            className={cn(
              "p-1 hover:bg-white/5 rounded transition-all",
              isSaving ? "text-green-500" : "text-[var(--color-ghost)]"
            )}
          >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          </button>
          <button 
            onClick={executeCode}
            disabled={isExecuting}
            className="px-3 py-1 bg-green-600 hover:bg-green-700 text-white text-[10px] rounded font-bold flex items-center gap-1.5 transition-all disabled:opacity-50"
          >
            {isExecuting ? <Loader2 size={12} className="animate-spin" /> : <Play size={10} fill="currentColor" />}
            RUN
          </button>
        </div>
      </div>
      <div className="flex-1 overflow-hidden p-0 relative font-mono">
        <Editor
          height="100%"
          language={activeFile?.endsWith(".ts") || activeFile?.endsWith(".tsx") ? "typescript" : activeFile?.endsWith(".json") ? "json" : activeFile?.endsWith(".py") ? "python" : "javascript"}
          theme={settings.theme}
          beforeMount={handleEditorWillMount}
          value={code}
          onChange={(value) => setCode(value || "")}
          options={{
            minimap: { enabled: settings.minimap },
            fontSize: settings.fontSize,
            fontFamily: '"SF Mono", "Fira Code", monospace',
            wordWrap: settings.wordWrap,
            padding: { top: 16 },
            scrollBeyondLastLine: false,
            lineNumbersMinChars: 3,
            renderLineHighlight: "all",
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            scrollbar: {
              vertical: "hidden",
              horizontal: "hidden"
            }
          }}
        />
      </div>
    </div>
  );

  const renderTerminal = () => (
    <div className="h-full flex flex-col bg-[var(--color-terminal)]">
      <div className="flex items-center justify-between px-4 py-2 border-b border-[var(--color-border-ui)] bg-black/20">
        <div className="flex items-center gap-4">
          <span className="text-[10px] font-bold text-[var(--color-ghost)] tracking-widest">TERMINAL</span>
          <div className="flex items-center gap-1">
             <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
             <span className="text-[9px] font-mono text-zinc-500">{currentTerminalCwd || "~"}/sandbox</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {output.stderr && (
            <button 
              onClick={suggestAiFix}
              className="text-[9px] font-bold text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/20 uppercase"
            >
              AI Fix
            </button>
          )}
          <button 
            onClick={() => setTerminalLines([])}
            className="text-[9px] font-bold text-[var(--color-ghost)] hover:text-white uppercase transition-colors"
          >
            Clear
          </button>
        </div>
      </div>
      <div 
        ref={terminalScrollRef}
        className="flex-1 p-4 font-mono text-[11px] overflow-auto custom-scrollbar"
      >
        <div className="space-y-1">
          {terminalLines.map((line, i) => (
            <div key={i} className="group">
              {line.type === 'input' && (
                <div className="flex items-start gap-2 text-zinc-500 py-1">
                  <span className="text-blue-500 shrink-0">$</span>
                  <span className="text-zinc-200">{line.text}</span>
                </div>
              )}
              {line.type === 'output' && (
                <pre className="text-[#a5d6ff] whitespace-pre-wrap ml-4 py-0.5">{line.text}</pre>
              )}
              {line.type === 'error' && (
                <pre className="text-red-400/90 whitespace-pre-wrap ml-4 py-0.5">{line.text}</pre>
              )}
            </div>
          ))}
          
          <form onSubmit={handleTerminalSubmit} className="flex items-center gap-2 pt-1 group">
            <span className="text-blue-500 shrink-0">$</span>
            <input 
              value={terminalInput}
              onChange={(e) => setTerminalInput(e.target.value)}
              onKeyDown={handleTerminalKeyDown}
              placeholder={isExecuting ? "Executing..." : "Enter command..."}
              disabled={isExecuting}
              className={cn(
                "flex-1 bg-transparent border-none outline-none text-zinc-200 placeholder:text-zinc-700",
                isExecuting && "opacity-50"
              )}
              autoFocus
            />
            {isExecuting && <Loader2 size={10} className="animate-spin text-zinc-500" />}
          </form>
        </div>

        {terminalLines.length === 0 && !isExecuting && (
          <div className="h-full flex flex-col items-center justify-center text-[var(--color-ghost)] gap-3 absolute inset-0 pointer-events-none opacity-20 transition-opacity group-hover:opacity-10">
            <TerminalIcon size={48} strokeWidth={1} />
            <p className="text-[10px] uppercase tracking-[0.3em] font-bold">Interactive Shell Ready</p>
          </div>
        )}
      </div>
    </div>
  );

  const renderChat = () => (
    <div className="h-full flex flex-col overflow-hidden bg-[var(--color-bg-sidebar)]">
      <div className="p-4 border-b border-[var(--color-border-ui)] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <div className="w-2 h-2 rounded-full gemini-gradient animate-pulse"></div>
          <span className="text-[10px] font-bold tracking-widest uppercase">Gemini Copilot</span>
        </div>
        <span className="text-[9px] text-[var(--color-ghost)]">v1.2.4</span>
      </div>
      <div className="flex-1 overflow-auto p-4 space-y-4">
        {chatMessages.length === 0 && (
          <div className="text-center py-10 space-y-3">
            <div className="w-12 h-12 gemini-gradient/20 rounded-xl flex items-center justify-center mx-auto opacity-50">
              <MessageSquare className="text-blue-400" size={24} />
            </div>
            <h3 className="text-sm font-bold uppercase tracking-wider">Assistant Offline</h3>
            <p className="text-[var(--color-ghost)] text-[10px] px-8">Connected to brain cluster 04. Ask about your code or errors.</p>
          </div>
        )}
        {chatMessages.map((msg, i) => (
          <div 
            key={i} 
            className={cn(
              "max-w-[90%] p-3 rounded text-[11px] leading-relaxed",
              msg.role === "user" 
                ? "bg-blue-600 text-white ml-auto rounded-tr-none" 
                : "bg-[var(--color-bg-editor)] text-[#e5e7eb] rounded-tl-none border border-[var(--color-border-ui)]"
            )}
          >
            {msg.role === 'model' && (
              <p className="text-blue-300 font-bold mb-1 text-[9px] uppercase tracking-tighter">Gemini Assistant</p>
            )}
            <div className="markdown-body prose prose-invert prose-xs max-w-none">
              <Markdown>{msg.text}</Markdown>
            </div>
          </div>
        ))}
        {isAiLoading && (
          <div className="bg-[var(--color-bg-editor)] text-[var(--color-ghost)] p-2 rounded rounded-tl-none border border-[var(--color-border-ui)] max-w-[80%] flex items-center gap-2 text-[10px]">
            <Loader2 size={10} className="animate-spin" />
            <span>Processing...</span>
          </div>
        )}
      </div>
      <form onSubmit={handleChatSubmit} className="p-3 border-t border-[var(--color-border-ui)] bg-black/40">
        <div className="relative">
          <input
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder="Ask Gemini..."
            className="w-full bg-black/40 border border-[var(--color-border-ui)] rounded-full py-2 px-4 pr-10 text-[11px] focus:outline-none focus:border-blue-500 transition-colors"
          />
          <button 
            type="submit"
            disabled={isAiLoading || !chatInput.trim()}
            className="absolute right-1 top-1 w-7 h-7 rounded-full gemini-gradient flex items-center justify-center text-white disabled:opacity-30 transition-all shadow-lg"
          >
            <ChevronRight size={14} strokeWidth={3} />
          </button>
        </div>
      </form>
    </div>
  );

  const renderSettings = () => (
    <div className="h-full flex flex-col overflow-auto bg-[var(--color-bg-sidebar)] pb-12">
      <div className="p-4 border-b border-[var(--color-border-ui)] flex items-center gap-3">
        <SettingsIcon size={18} className="text-[var(--color-ghost)]" />
        <span className="text-[12px] font-bold text-white uppercase tracking-widest">Settings</span>
      </div>
      <div className="p-4 space-y-6 text-[#e5e7eb] max-w-sm mx-auto w-full">
        <div className="space-y-3">
          <label className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-ghost)]">Theme</label>
          <div className="grid grid-cols-2 gap-2">
            {[
              { id: "high-density", label: "High Density" },
              { id: "vs-dark", label: "VS Dark" },
              { id: "light", label: "Light" }
            ].map(t => (
              <button
                key={t.id}
                onClick={() => setSettings(s => ({ ...s, theme: t.id }))}
                className={cn(
                  "p-3 rounded text-left border text-[11px] font-medium transition-colors flex items-center justify-between",
                  settings.theme === t.id 
                    ? "border-[var(--color-accent)] text-[var(--color-accent)] bg-blue-500/10" 
                    : "border-[var(--color-border-ui)] hover:bg-white/5"
                )}
              >
                {t.label}
                {settings.theme === t.id && <Check size={14} />}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          <label className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-ghost)] text-left flex">Font Size</label>
          <div className="flex items-center gap-4 p-3 bg-black/20 border border-[var(--color-border-ui)] rounded">
            <input 
               type="range" 
               min="10" max="24" 
               value={settings.fontSize} 
               onChange={(e) => setSettings(s => ({ ...s, fontSize: Number(e.target.value) }))}
               className="flex-1 accent-blue-500"
            />
            <span className="w-8 text-right font-mono font-bold text-[var(--color-accent)] text-[12px]">{settings.fontSize}px</span>
          </div>
        </div>

        <div className="space-y-3">
          <label className="text-[10px] font-bold uppercase tracking-widest text-[var(--color-ghost)] text-left flex">Editor Options</label>
          <div className="space-y-2">
            <button
              onClick={() => setSettings(s => ({ ...s, wordWrap: s.wordWrap === 'on' ? 'off' : 'on' }))}
              className="w-full flex items-center justify-between p-3 rounded border border-[var(--color-border-ui)] hover:bg-white/5 transition-colors"
            >
              <span className="text-[11px] font-medium">Word Wrap</span>
              <div className={cn("w-8 h-4 rounded-full p-0.5 transition-colors", settings.wordWrap === 'on' ? 'bg-blue-500' : 'bg-zinc-700')}>
                <div className={cn("w-3 h-3 bg-white rounded-full transition-transform", settings.wordWrap === 'on' ? 'translate-x-4' : '')} />
              </div>
            </button>
            <button
              onClick={() => setSettings(s => ({ ...s, minimap: !s.minimap }))}
              className="w-full flex items-center justify-between p-3 rounded border border-[var(--color-border-ui)] hover:bg-white/5 transition-colors"
            >
              <span className="text-[11px] font-medium">Show Minimap</span>
              <div className={cn("w-8 h-4 rounded-full p-0.5 transition-colors", settings.minimap ? 'bg-blue-500' : 'bg-zinc-700')}>
                <div className={cn("w-3 h-3 bg-white rounded-full transition-transform", settings.minimap ? 'translate-x-4' : '')} />
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen flex text-[11px] bg-[var(--color-bg-main)] overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-64 flex-col border-r border-[var(--color-border-ui)] bg-[var(--color-bg-sidebar)] shrink-0 shadow-xl z-20">
        {renderFiles()}
      </aside>

      {/* Main Container */}
      <div className="flex-1 flex flex-col min-w-0 max-w-md md:max-w-none mx-auto border-x md:border-x-0 border-[var(--color-border-ui)] relative shadow-2xl md:shadow-none bg-[var(--color-bg-main)]">
        {/* Header Decoration */}
        <div className="p-3 pb-1 flex items-center gap-2 bg-black/20 border-b border-[var(--color-border-ui)]">
          <div className="w-2 h-2 rounded-full bg-red-500/80"></div>
          <div className="w-2 h-2 rounded-full bg-yellow-500/80"></div>
          <div className="w-2 h-2 rounded-full bg-green-500/80"></div>
          <span className="ml-2 text-[9px] uppercase tracking-[0.2em] font-bold opacity-30">Gemini Code Studio • Remote</span>
        </div>

        {/* Viewport for active tab */}
        <main className="flex-1 overflow-hidden relative">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, scale: 0.98 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.02 }}
              transition={{ duration: 0.15 }}
              className="h-full"
            >
              {activeTab === "files" && <div className="md:hidden h-full">{renderFiles()}</div>}
              {activeTab === "files" && <div className="hidden md:flex items-center justify-center h-full text-zinc-500 px-12 text-center flex-col gap-4">
                <Files size={48} className="opacity-20" />
                <p className="max-w-xs text-[10px] uppercase tracking-widest leading-loose">Explorer is active on the sidebar. Select a file to continue.</p>
              </div>}
              {activeTab === "editor" && renderEditor()}
              {activeTab === "terminal" && renderTerminal()}
              {activeTab === "chat" && renderChat()}
              {activeTab === "settings" && renderSettings()}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Navigation Bar */}
        <nav className="flex items-center justify-around p-2 border-t border-[var(--color-border-ui)] bg-[var(--color-bg-sidebar)] backdrop-blur-xl pb-6 md:pb-2 relative z-50">
          <NavButton 
            active={activeTab === "files"} 
            icon={<Files size={18} />} 
            label="Explorer" 
            onClick={() => setActiveTab("files")} 
            className="md:hidden"
          />
          <NavButton 
            active={activeTab === "editor"} 
            icon={<Code2 size={18} />} 
            label="Editor" 
            onClick={() => setActiveTab("editor")} 
          />
          <NavButton 
            active={activeTab === "terminal"} 
            icon={<TerminalIcon size={18} />} 
            label="Terminal" 
            onClick={() => setActiveTab("terminal")} 
          />
          <NavButton 
            active={activeTab === "chat"} 
            icon={<div className="relative">
              <MessageSquare size={18} />
              <div className="absolute -top-1 -right-1 w-1.5 h-1.5 gemini-gradient rounded-full"></div>
            </div>} 
            label="Copilot" 
            onClick={() => setActiveTab("chat")} 
          />
          <NavButton 
            active={activeTab === "settings"} 
            icon={<SettingsIcon size={18} />} 
            label="Settings" 
            onClick={() => setActiveTab("settings")} 
          />
        </nav>
      </div>
    </div>
  );
}

function NavButton({ active, icon, label, onClick, className }: { active: boolean; icon: React.ReactNode; label: string; onClick: () => void; className?: string }) {
  return (
    <button 
      onClick={onClick}
      className={cn(
        "flex flex-col items-center gap-1 transition-all px-4 py-1",
        active ? "text-[var(--color-accent)]" : "text-[var(--color-ghost)] hover:text-zinc-300",
        className
      )}
    >
      {icon}
      <span className="text-[8px] font-bold uppercase tracking-wider">{label}</span>
      {active && (
        <motion.div 
          layoutId="nav-indicator" 
          className="h-0.5 w-4 bg-[var(--color-accent)] rounded-full mt-0.5" 
        />
      )}
    </button>
  );
}

