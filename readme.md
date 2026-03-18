## 📦 一、项目整体架构

一个浏览器扩展钱包主要由三个核心部分组成：

```mermaid
flowchart TD
    subgraph A[浏览器扩展钱包]
        A1[背景脚本<br>Background Script] --> A2[内容脚本<br>Content Script]
        A2 --> A3[弹出页<br>Popup]
        A1 <--> A3
    end

    subgraph B[网页 dApp]
        B1[window.ethereum<br>Provider]
    end

    A2 -- 注入 Provider --> B1
    B1 -- 消息通信 --> A2
    A2 -- 转发请求 --> A1
    A1 -- 处理签名 --> A3
```

### 各模块职责

| 模块 | 技术栈建议 | 核心职责 |
|------|-----------|---------|
| **背景脚本** | TypeScript, webextension-polyfill | 长期运行的后台进程，管理状态、处理消息、协调签名流程 |
| **内容脚本** | TypeScript | 注入到每个网页中，负责与 dApp 通信，转发请求到背景脚本 |
| **弹出页** | React + TypeScript, Tailwind CSS | 用户主界面（资产看板、发送、设置），管理用户交互 |
| **存储层** | chrome.storage.local, IndexedDB | 加密存储私钥/助记词、缓存交易历史 |

## 🏗️ 二、项目初始化与配置

### 1. 创建项目结构
```bash
# 使用 Vite 创建 React 项目（支持多入口）
npm create vite@latest my-wallet -- --template react-ts
cd my-wallet
npm install webextension-polyfill ethers
```

### 2. 配置 Manifest V3
这是扩展的配置文件，**manifest.json** 是关键：

```json
{
  "manifest_version": 3,
  "name": "我的钱包",
  "version": "1.0.0",
  "description": "EVM 浏览器扩展钱包",
  "action": {
    "default_popup": "index.html",  // 点击图标弹出的页面
    "default_icon": {...}
  },
  "background": {
    "service_worker": "src/background.ts",  // 背景脚本
    "type": "module"
  },
  "content_scripts": [{
    "matches": ["<all_urls>"],  // 注入所有网页
    "js": ["src/content.ts"],
    "run_at": "document_start"  // 尽早注入
  }],
  "permissions": [
    "storage",      // 用于存储加密数据
    "unlimitedStorage"  // 存储交易历史等
  ],
  "host_permissions": [
    "<all_urls>"    // 允许与所有网站通信
  ],
  "web_accessible_resources": [{
    "resources": ["inpage.js"],  // 注入到页面的 provider
    "matches": ["<all_urls>"]
  }]
}
```

## 🔧 三、核心模块详细实现

### 1. 内容脚本（Content Script） - 通信桥梁

内容脚本负责向网页注入 Provider，并作为消息中继：

```typescript
// src/content.ts
import { v4 as uuidv4 } from 'uuid';

// 1. 注入 Provider 脚本到页面
const injectScript = () => {
  try {
    const container = document.head || document.documentElement;
    const scriptTag = document.createElement('script');
    scriptTag.src = chrome.runtime.getURL('inpage.js');  // 从扩展加载
    scriptTag.onload = () => scriptTag.remove();
    container.insertBefore(scriptTag, container.children[0]);
  } catch (error) {
    console.error('Provider injection failed:', error);
  }
};

// 2. 监听来自页面（dApp）的消息
window.addEventListener('message', async (event) => {
  if (event.data?.target !== 'extension') return;

  // 转发到背景脚本处理
  const response = await chrome.runtime.sendMessage({
    id: uuidv4(),
    method: event.data.method,
    params: event.data.params,
    origin: event.origin
  });

  // 将结果返回给页面
  window.postMessage({
    target: 'inpage',
    id: event.data.id,
    result: response
  }, '*');
});

// 3. 监听来自背景脚本的消息（如账户变更）
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'accountsChanged') {
    window.postMessage({
      target: 'inpage',
      method: 'accountsChanged',
      params: [message.accounts]
    }, '*');
  }
});

injectScript();
```

### 2. 注入页面脚本（Inpage Script） - Provider 实现

这个脚本会被注入到网页中，向 dApp 暴露 `window.ethereum` 对象，遵循 **EIP-1193 标准**：

```typescript
// src/inpage.ts
class EthereumProvider {
  private isConnected = false;
  private accounts: string[] = [];
  private chainId = '0x1';  // 默认主网

  // EIP-1193 必需的方法
  async request({ method, params }: { method: string; params?: any[] }) {
    // 发送消息到内容脚本，等待返回
    return new Promise((resolve, reject) => {
      const id = Math.random().toString(36);
      
      const handler = (event: MessageEvent) => {
        if (event.data?.target === 'inpage' && event.data.id === id) {
          window.removeEventListener('message', handler);
          if (event.data.error) reject(event.data.error);
          else resolve(event.data.result);
        }
      };
      
      window.addEventListener('message', handler);
      
      window.postMessage({
        target: 'extension',
        id,
        method,
        params
      }, '*');
    });
  }

  // 事件监听（EIP-1193 必需）
  on(event: string, callback: (...args: any[]) => void) {
    // 实现事件监听...
  }
}

// 注入到 window
Object.defineProperty(window, 'ethereum', {
  value: new EthereumProvider(),
  writable: false
});
```

### 3. 背景脚本（Background Script） - 业务核心

背景脚本是钱包的大脑，负责密钥管理、交易签名、状态协调：

```typescript
// src/background.ts
import { ethers } from 'ethers';

// 存储加密后的钱包数据
interface WalletState {
  encryptedSeed: string;  // 加密的助记词
  accounts: string[];     // 派生地址列表
  selectedAccount: number;
  networks: Network[];
  currentNetwork: number;
}

class BackgroundService {
  private state: WalletState;
  private providers: Map<number, ethers.JsonRpcProvider>;

  constructor() {
    this.loadState();
    this.setupMessageListeners();
  }

  // 处理来自内容脚本的消息
  private setupMessageListeners() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      switch (message.method) {
        case 'eth_requestAccounts':
          return this.handleRequestAccounts(sender.origin, sendResponse);
        case 'eth_sendTransaction':
          return this.handleSendTransaction(message.params[0], sender.origin, sendResponse);
        case 'personal_sign':
          return this.handleSignMessage(message.params, sender.origin, sendResponse);
        // ... 其他方法
      }
      return true;  // 异步响应
    });
  }

  // 请求账户（弹出授权）
  private async handleRequestAccounts(origin: string, sendResponse: Function) {
    // 打开弹出页让用户确认
    await chrome.windows.create({
      url: 'index.html#/connect?origin=' + encodeURIComponent(origin),
      type: 'popup',
      width: 360,
      height: 600
    });
    
    // 等待用户确认后返回账户
    const accounts = this.state.accounts.map(addr => addr);
    sendResponse(accounts);
  }

  // 签名交易（弹出确认）
  private async handleSendTransaction(txParams: any, origin: string, sendResponse: Function) {
    // 打开弹出页让用户确认交易
    await chrome.windows.create({
      url: `index.html#/confirm-tx?params=${encodeURIComponent(JSON.stringify(txParams))}`,
      type: 'popup',
      width: 360,
      height: 600
    });
    
    // 等待用户确认后签名并发送
    const provider = this.providers.get(this.state.currentNetwork);
    const wallet = await this.getWallet(this.state.selectedAccount);
    const tx = await wallet.sendTransaction(txParams);
    sendResponse(tx.hash);
  }
}

new BackgroundService();
```

### 4. 弹出页（Popup） - React 界面

弹出页是用户直接交互的界面，用 React 开发：

```typescript
// src/popup/App.tsx
import { useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

function App() {
  const [accounts, setAccounts] = useState<string[]>([]);
  const [balance, setBalance] = useState<string>('0');
  const [network, setNetwork] = useState<string>('Ethereum');

  useEffect(() => {
    // 从背景脚本获取状态
    chrome.runtime.sendMessage({ method: 'getState' }, (response) => {
      setAccounts(response.accounts);
      setNetwork(response.network);
    });
  }, []);

  return (
    <div className="w-80 p-4">
      <header className="flex justify-between items-center mb-4">
        <h1 className="text-xl font-bold">我的钱包</h1>
        <NetworkSwitcher />
      </header>
      
      <AccountCard address={accounts[0]} balance={balance} />
      
      <div className="grid grid-cols-3 gap-2 my-4">
        <ActionButton icon="send" label="发送" />
        <ActionButton icon="receive" label="接收" />
        <ActionButton icon="swap" label="兑换" />
      </div>

      <TransactionHistory />
    </div>
  );
}
```

## 🔐 四、关键技术要点

### 1. 密钥安全存储

私钥绝不能明文存储。标准做法是：
- 用户设置密码时，用此密码加密助记词（如 AES-256-GCM）
- 加密后的数据存入 `chrome.storage.local`
- 密码本身**永不存储**，每次解锁时验证

```typescript
// 加密存储示例
async function encryptAndStore(seed: string, password: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt);  // PBKDF2
  
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(seed)
  );
  
  await chrome.storage.local.set({
    encryptedSeed: { salt, iv, data: encrypted }
  });
}
```

### 2. dApp 交互流程

当用户访问 dApp 并点击“连接钱包”时，完整流程是：

1. dApp 调用 `window.ethereum.request({ method: 'eth_requestAccounts' })`
2. 内容脚本拦截请求，转发给背景脚本
3. 背景脚本打开弹出页，显示连接请求
4. 用户点击“连接”后，背景脚本返回账户列表
5. 内容脚本通过 `postMessage` 将账户返回给 dApp
6. dApp 收到账户，更新 UI

### 3. 交易模拟与安全

为了防范恶意 dApp，在用户签名前应**模拟交易**：

```typescript
async function simulateTransaction(txParams: any) {
  const provider = new ethers.JsonRpcProvider(RPC_URL);
  
  try {
    // 模拟执行，看是否会失败
    const result = await provider.call(txParams);
    // 解析结果，向用户展示预期变化
    return { success: true, result };
  } catch (error) {
    return { success: false, error: error.message };
  }
}
```

### 4. 多链支持

通过维护多个 RPC Provider 实现多链切换：

```typescript
const networks = {
  1: { name: 'Ethereum', rpc: 'https://mainnet.infura.io/v3/...' },
  137: { name: 'Polygon', rpc: 'https://polygon-rpc.com' },
  42161: { name: 'Arbitrum', rpc: 'https://arb1.arbitrum.io/rpc' }
};
```

## 📦 五、构建与发布

### 1. 使用 Vite 配置多入口构建

```javascript
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        popup: resolve(__dirname, 'popup.html'),
        background: resolve(__dirname, 'src/background.ts'),
        content: resolve(__dirname, 'src/content.ts'),
        inpage: resolve(__dirname, 'src/inpage.ts')
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'chunks/[name].[hash].js',
        assetFileNames: 'assets/[name].[ext]'
      }
    }
  }
});
```

### 2. 打包与发布
```bash
npm run build  # 生成 dist 文件夹
```

然后：
- **Chrome 网上应用店**：打包成 zip 上传开发者后台
- **Firefox Add-ons**：需要额外调整 manifest 兼容性
- **Edge 加载项商店**：与 Chrome 基本兼容

## 🎯 总结

开发一个浏览器扩展钱包涉及：

1. **三层架构**：背景脚本（核心逻辑）+ 内容脚本（通信桥梁）+ 弹出页（用户界面）
2. **安全第一**：密钥加密存储、交易模拟、用户确认每一步
3. **标准兼容**：实现 EIP-1193 Provider，让所有 dApp 都能识别
4. **流畅体验**：React 构建界面，实时反馈交易状态

如果你想从零开始实现，建议先搭建基础通信框架（内容脚本 ↔ 背景脚本），然后逐步添加密钥管理、交易签名、UI 界面。过程中遇到具体问题，欢迎继续交流！