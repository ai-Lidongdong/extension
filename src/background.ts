import { ethers } from 'ethers';
import { decryptString, encryptString, type EncryptedBlobV1 } from './shared/crypto';
import { loadState, saveState, type StoredStateV1 } from './shared/storage';

type RpcRequest = {
  id: string;
  method: string;
  params?: unknown;
  origin?: string;
};

type WalletCreateParams = { password: string };
type WalletImportParams = { phrase: string; password: string };
type WalletUnlockParams = { password: string };
type WalletSetChainParams = { chainId: string };

const networks = {
  '0x1': { name: 'Ethereum', rpcUrl: 'https://cloudflare-eth.com' },
  '0x89': { name: 'Polygon', rpcUrl: 'https://polygon-rpc.com' },
  '0xa4b1': { name: 'Arbitrum', rpcUrl: 'https://arb1.arbitrum.io/rpc' },
} as const satisfies Record<string, { name: string; rpcUrl: string }>;

class BackgroundService {
  private state: StoredStateV1 | null = null;
  private unlockedPhrase: string | null = null;
  private pendingConnectByOrigin = new Map<
    string,
    { resolve: (accounts: string[]) => void; reject: (err: Error) => void }
  >();
  private pendingTxById = new Map<
    string,
    {
      tx: Record<string, unknown>;
      origin: string;
      resolve: (hash: string) => void;
      reject: (err: Error) => void;
    }
  >();
  private pendingSignById = new Map<
    string,
    {
      message: string;
      origin: string;
      resolve: (sig: string) => void;
      reject: (err: Error) => void;
    }
  >();
  private providersByChainId = new Map<string, ethers.JsonRpcProvider>();

  async init() {
    this.state = await loadState();
    this.setupMessageListeners();
  }

  private assertReady() {
    if (!this.state) throw new Error('Service not ready');
  }

  private setupMessageListeners() {
    chrome.runtime.onMessage.addListener((message: RpcRequest, _sender, sendResponse) => {
      void this.handleMessage(message)
        .then((res) => sendResponse(res))
        .catch((err) => {
          const msg =
            err instanceof Error ? err.message : typeof err === 'string' ? err : '未知错误';
          sendResponse({ error: { message: msg } });
        });
      return true;
    });
  }

  private async handleMessage(message: RpcRequest): Promise<unknown> {
    if (!message || typeof message !== 'object' || typeof message.method !== 'string') {
      throw new Error('Bad request');
    }

    this.assertReady();

    if (message.method === 'wallet_getState') return this.publicState();

    if (message.method === 'wallet_create') {
      const params = message.params as WalletCreateParams;
      if (!params?.password) throw new Error('Missing password');
      return await this.createWallet(params.password);
    }

    if (message.method === 'wallet_import') {
      const params = message.params as WalletImportParams;
      if (!params?.password) throw new Error('Missing password');
      if (!params?.phrase) throw new Error('Missing phrase');
      return await this.importWallet(params.phrase, params.password);
    }

    if (message.method === 'wallet_unlock') {
      const params = message.params as WalletUnlockParams;
      if (!params?.password) throw new Error('Missing password');
      return await this.unlock(params.password);
    }

    if (message.method === 'wallet_getNetworks') {
      return Object.entries(networks).map(([chainId, v]) => ({
        chainId,
        name: v.name,
      }));
    }

    if (message.method === 'wallet_setChainId') {
      const params = message.params as WalletSetChainParams;
      if (!params?.chainId) throw new Error('Missing chainId');
      return await this.setChainId(params.chainId);
    }

    if (message.method === 'wallet_connectResult') {
      const params = message.params as { origin: string; approved: boolean };
      if (!params?.origin) throw new Error('Missing origin');
      return await this.finishConnect(params.origin, params.approved);
    }

    if (message.method === 'wallet_txResult') {
      const params = message.params as { id: string; approved: boolean };
      if (!params?.id) throw new Error('Missing id');
      return await this.finishTx(params.id, params.approved);
    }

    if (message.method === 'wallet_signResult') {
      const params = message.params as { id: string; approved: boolean };
      if (!params?.id) throw new Error('Missing id');
      return await this.finishSign(params.id, params.approved);
    }

    if (message.method === 'wallet_getPendingTx') {
      const params = message.params as { id: string };
      if (!params?.id) throw new Error('Missing id');
      const pending = this.pendingTxById.get(params.id);
      if (!pending) throw new Error('No pending tx');
      return { id: params.id, origin: pending.origin, tx: pending.tx };
    }

    if (message.method === 'wallet_getPendingSign') {
      const params = message.params as { id: string };
      if (!params?.id) throw new Error('Missing id');
      const pending = this.pendingSignById.get(params.id);
      if (!pending) throw new Error('No pending sign');
      return { id: params.id, origin: pending.origin, message: pending.message };
    }

    return await this.handleRpc(message);
  }

  private publicState() {
    this.assertReady();
    return {
      hasWallet: Boolean(this.state!.encryptedSeed),
      isUnlocked: Boolean(this.unlockedPhrase),
      accounts: this.state!.accounts,
      selectedAccount: this.state!.selectedAccount,
      chainId: this.state!.currentChainId,
    };
  }

  private async createWallet(password: string) {
    this.assertReady();
    const wallet = ethers.Wallet.createRandom();
    const phrase = wallet.mnemonic?.phrase;
    if (!phrase) throw new Error('Failed to generate mnemonic');

    const encryptedSeed = await encryptString(phrase, password);
    const { accounts, selectedAccount } = await this.deriveAccounts(phrase, 1);

    this.state = {
      ...this.state!,
      encryptedSeed,
      accounts,
      selectedAccount,
    };
    this.unlockedPhrase = phrase;

    await saveState(this.state);
    return { phrase, accounts };
  }

  private async importWallet(phrase: string, password: string) {
    this.assertReady();
    const normalized = phrase.trim().toLowerCase().replace(/\s+/g, ' ');

    await this.deriveAccounts(normalized, 1);

    const encryptedSeed = await encryptString(normalized, password);
    const { accounts, selectedAccount } = await this.deriveAccounts(normalized, 1);

    this.state = {
      ...this.state!,
      encryptedSeed,
      accounts,
      selectedAccount,
    };
    this.unlockedPhrase = normalized;

    await saveState(this.state);
    return { accounts };
  }

  private async unlock(password: string) {
    this.assertReady();
    if (!this.state!.encryptedSeed) throw new Error('Wallet not created');

    const blob = this.state!.encryptedSeed as EncryptedBlobV1;
    const phrase = await decryptString(blob, password);

    const { accounts, selectedAccount } = await this.deriveAccounts(phrase, 1);
    this.state = {
      ...this.state!,
      accounts,
      selectedAccount,
    };
    this.unlockedPhrase = phrase;

    await saveState(this.state);
    return this.publicState();
  }

  private async deriveAccounts(phrase: string, count: number) {
    const accounts: string[] = [];
    for (let i = 0; i < count; i++) {
      const path = `m/44'/60'/0'/0/${i}`;
      const hd = ethers.HDNodeWallet.fromPhrase(phrase, undefined, path);
      accounts.push(hd.address);
    }
    return { accounts, selectedAccount: 0 };
  }

  private async getSigner() {
    if (!this.unlockedPhrase) throw new Error('Wallet locked');
    const index = this.state!.selectedAccount;
    const path = `m/44'/60'/0'/0/${index}`;
    const hd = ethers.HDNodeWallet.fromPhrase(this.unlockedPhrase, undefined, path);
    return hd;
  }

  private async handleRpc(message: RpcRequest): Promise<unknown> {
    const chainId = this.state!.currentChainId;

    if (message.method === 'eth_chainId') return chainId;
    if (message.method === 'net_version') return parseInt(chainId, 16).toString(10);

    if (message.method === 'eth_accounts') {
      const origin = message.origin || '';
      if (!this.isOriginPermitted(origin)) return [];
      if (!this.unlockedPhrase) return [];
      return this.state!.accounts;
    }

    if (message.method === 'eth_requestAccounts') {
      const origin = message.origin || '';
      if (!origin) throw new Error('Missing origin');

      if (this.isOriginPermitted(origin)) {
        if (!this.unlockedPhrase) throw new Error('Wallet locked');
        return this.state!.accounts;
      }

      if (!this.unlockedPhrase) throw new Error('Wallet locked');
      return await this.requestConnect(origin);
    }

    if (message.method === 'personal_sign') {
      const origin = message.origin || '';
      if (!this.isOriginPermitted(origin)) throw new Error('Unauthorized origin');
      if (!this.unlockedPhrase) throw new Error('Wallet locked');

      const params = Array.isArray(message.params) ? message.params : [];
      const p0 = params[0];
      const p1 = params[1];
      const isAddr = (v: unknown) =>
        typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v);
      const msg = typeof p0 === 'string' && !isAddr(p0) ? p0 : (p1 as string);
      if (typeof msg !== 'string') throw new Error('Bad params');

      return await this.requestSign(message.id, origin, msg);
    }

    if (message.method === 'eth_sendTransaction') {
      const origin = message.origin || '';
      if (!this.isOriginPermitted(origin)) throw new Error('Unauthorized origin');
      if (!this.unlockedPhrase) throw new Error('Wallet locked');

      const params = Array.isArray(message.params) ? message.params : [];
      const tx = params[0];
      if (!tx || typeof tx !== 'object') throw new Error('Bad params');

      return await this.requestTx(message.id, origin, tx as Record<string, unknown>);
    }

    if (message.method === 'eth_getBalance') {
      const params = Array.isArray(message.params) ? message.params : [];
      const address = params[0];
      if (typeof address !== 'string') throw new Error('Bad params');
      const provider = this.getProvider(chainId);
      const balance = await provider.getBalance(address);
      return ethers.toQuantity(balance);
    }

    throw new Error(`Unsupported method: ${message.method}`);
  }

  private getProvider(chainId: string) {
    const cached = this.providersByChainId.get(chainId);
    if (cached) return cached;

    const rpcUrl = networks[chainId as keyof typeof networks]?.rpcUrl;
    if (!rpcUrl) throw new Error(`No RPC configured for chainId: ${chainId}`);

    const provider = new ethers.JsonRpcProvider(rpcUrl);
    this.providersByChainId.set(chainId, provider);
    return provider;
  }

  private async setChainId(chainId: string) {
    this.assertReady();
    if (!networks[chainId as keyof typeof networks]) {
      throw new Error(`Unsupported chainId: ${chainId}`);
    }

    this.state = { ...this.state!, currentChainId: chainId };
    await saveState(this.state);

    await this.broadcastToAllTabs({ type: 'chainChanged', chainId });
    if (this.unlockedPhrase) {
      await this.broadcastToAllTabs({ type: 'accountsChanged', accounts: this.state.accounts });
    }
    return { ok: true };
  }

  private async broadcastToAllTabs(message: unknown) {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(
      tabs
        .map((t) => t.id)
        .filter((id): id is number => typeof id === 'number')
        .map((id) => chrome.tabs.sendMessage(id, message).catch(() => undefined)),
    );
  }

  private isOriginPermitted(origin: string) {
    return Boolean(this.state!.permittedOrigins[origin]);
  }

  private async requestConnect(origin: string) {
    if (this.pendingConnectByOrigin.has(origin)) {
      throw new Error('Connect request already pending');
    }

    const url = chrome.runtime.getURL(
      `popup.html#/connect?origin=${encodeURIComponent(origin)}`,
    );
    await chrome.windows.create({
      url,
      type: 'popup',
      width: 360,
      height: 600,
    });

    return await new Promise<string[]>((resolve, reject) => {
      this.pendingConnectByOrigin.set(origin, {
        resolve,
        reject,
      });
    });
  }

  private async requestTx(id: string, origin: string, tx: Record<string, unknown>) {
    if (this.pendingTxById.has(id)) throw new Error('Tx request already pending');

    const url = chrome.runtime.getURL(
      `popup.html#/confirm-tx?id=${encodeURIComponent(id)}&origin=${encodeURIComponent(origin)}`,
    );
    await chrome.windows.create({ url, type: 'popup', width: 360, height: 600 });

    return await new Promise<string>((resolve, reject) => {
      this.pendingTxById.set(id, { tx, origin, resolve, reject });
    });
  }

  private async finishTx(id: string, approved: boolean) {
    const pending = this.pendingTxById.get(id);
    if (!pending) throw new Error('No pending tx');
    this.pendingTxById.delete(id);

    if (!approved) {
      pending.reject(new Error('User rejected'));
      return { ok: true };
    }

    const chainId = this.state!.currentChainId;
    const provider = this.getProvider(chainId);
    const signer = (await this.getSigner()).connect(provider);

    const tx = pending.tx;
    const txRequest: ethers.TransactionRequest = {
      to: typeof tx.to === 'string' ? tx.to : undefined,
      from: typeof tx.from === 'string' ? tx.from : undefined,
      data: typeof tx.data === 'string' ? tx.data : undefined,
      value: typeof tx.value === 'string' ? BigInt(tx.value) : undefined,
      gasLimit:
        typeof tx.gas === 'string'
          ? BigInt(tx.gas)
          : typeof tx.gasLimit === 'string'
            ? BigInt(tx.gasLimit)
            : undefined,
      gasPrice: typeof tx.gasPrice === 'string' ? BigInt(tx.gasPrice) : undefined,
      nonce: typeof tx.nonce === 'string' ? Number(BigInt(tx.nonce)) : undefined,
      chainId: Number.parseInt(chainId, 16),
    };

    const resp = await signer.sendTransaction(txRequest);
    pending.resolve(resp.hash);
    return { ok: true, hash: resp.hash };
  }

  private async requestSign(id: string, origin: string, message: string) {
    if (this.pendingSignById.has(id)) throw new Error('Sign request already pending');

    const url = chrome.runtime.getURL(
      `popup.html#/sign-message?id=${encodeURIComponent(id)}&origin=${encodeURIComponent(origin)}`,
    );
    await chrome.windows.create({ url, type: 'popup', width: 360, height: 600 });

    return await new Promise<string>((resolve, reject) => {
      this.pendingSignById.set(id, { message, origin, resolve, reject });
    });
  }

  private async finishSign(id: string, approved: boolean) {
    const pending = this.pendingSignById.get(id);
    if (!pending) throw new Error('No pending sign');
    this.pendingSignById.delete(id);

    if (!approved) {
      pending.reject(new Error('User rejected'));
      return { ok: true };
    }

    const signer = await this.getSigner();
    const msg = pending.message;
    const bytes = /^0x[0-9a-fA-F]*$/.test(msg) ? ethers.getBytes(msg) : msg;
    const sig = await signer.signMessage(bytes as any);
    pending.resolve(sig);
    return { ok: true, signature: sig };
  }

  private async finishConnect(origin: string, approved: boolean) {
    const pending = this.pendingConnectByOrigin.get(origin);
    if (!pending) throw new Error('No pending connect');

    this.pendingConnectByOrigin.delete(origin);

    if (!approved) {
      pending.reject(new Error('User rejected'));
      return { ok: true };
    }

    this.state!.permittedOrigins[origin] = true;
    await saveState(this.state!);

    pending.resolve(this.state!.accounts);
    return { ok: true };
  }
}

const service = new BackgroundService();
void service.init();

