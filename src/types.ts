export interface SandboxFile {
  name: string;
  isDirectory: boolean;
  size: number;
  mtime: string;
  path: string;
}

export interface ChatMessage {
  role: 'user' | 'model';
  text: string;
  timestamp: number;
}
