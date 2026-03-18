/// <reference types="chrome" />
import React from 'react';
import { ethers } from 'ethers';
import { LOGO } from "../constants";

function parseHash() {
  const raw = window.location.hash || '';
  const [pathPart, queryPart] = raw.replace(/^#/, '').split('?', 2);
  const path = pathPart || '/';
  const query = new URLSearchParams(queryPart || '');
  return { path, query };
}

type PublicState = {
  hasWallet: boolean;
  isUnlocked: boolean;
  accounts: string[];
  selectedAccount: number;
  chainId: string;
};

type NetworkItem = { chainId: string; name: string };

function shortAddr(addr: string) {
  if (!addr) return '—';
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function HeaderBar({
  chainId,
  networks,
  onOpenChain,
  onChangeChain,
  onOpenSettings,
}: {
  chainId: string;
  networks: NetworkItem[];
  onOpenChain: () => void;
  onChangeChain: (chainId: string) => void;
  onOpenSettings: () => void;
}) {
  return (
      <header className="topbar">
      <button className="icon_btn" onClick={onOpenChain} title="切换链">
        ⛓
      </button>

      <div className="topbar_mid">
        <div className="topbar_ttl">我的钱包</div>
      </div>

      <div className="topbar_r">
        <select
          className="net_sel"
          value={chainId}
          onChange={(e) => onChangeChain(e.target.value)}
          aria-label="网络切换"
        >
          {networks.map((n) => (
            <option key={n.chainId} value={n.chainId}>
              {n.name}
            </option>
          ))}
        </select>
        <button className="icon_btn" onClick={onOpenSettings} title="设置">
          ⚙
        </button>
      </div>
    </header>
  );
}

function ConnectPage({ origin }: { origin: string }) {
  const onApprove = async (approved: boolean) => {
    await chrome.runtime.sendMessage({
      method: 'wallet_connectResult',
      params: { origin, approved },
    });
    window.close();
  };

  return (
    <div className="app">
      <header className="hd">
        <div className="ttl">连接请求</div>
        <div className="sub">允许网站访问你的账户地址</div>
      </header>
      <main className="bd">
        <div className="card">
          <div className="label">网站来源</div>
          <div className="text" style={{ wordBreak: 'break-all' }}>
            {origin}
          </div>
        </div>

        <div style={{ height: 12 }} />

        <div className="row">
          <button className="btn btn_ghost" onClick={() => void onApprove(false)}>
            拒绝
          </button>
          <button className="btn" onClick={() => void onApprove(true)}>
            连接
          </button>
        </div>
      </main>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="fld">
      <div className="label">{label}</div>
      {children}
    </div>
  );
}

function SetupPage({
  onDone,
}: {
  onDone: (createdPhrase?: string) => void;
}) {
  const [password, setPassword] = React.useState('');
  const [phrase, setPhrase] = React.useState('');
  const [mode, setMode] = React.useState<'create' | 'import'>('create');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      if (mode === 'create') {
        const res = await chrome.runtime.sendMessage({
          method: 'wallet_create',
          params: { password },
        });
        const phraseOut = (res as any)?.phrase as string | undefined;
        onDone(phraseOut);
        return;
      }

      await chrome.runtime.sendMessage({
        method: 'wallet_import',
        params: { phrase, password },
      });
      onDone(undefined);
    } catch (e) {
      setErr(e instanceof Error ? e.message : '失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <main className="bd">

      <img src={LOGO} className="logo" alt="logo" />
        <div className="seg">
          <button
            className={`seg_btn ${mode === 'create' ? 'seg_btn_on' : ''}`}
            onClick={() => setMode('create')}
          >
            创建
          </button>
          <button
            className={`seg_btn ${mode === 'import' ? 'seg_btn_on' : ''}`}
            onClick={() => setMode('import')}
          >
            导入
          </button>
        </div>

        <div style={{ height: 12 }} />

        {mode === 'import' ? (
          <Field label="助记词">
            <textarea
              className="ipt ipt_area"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              placeholder="输入 12/24 个单词"
            />
          </Field>
        ) : null}

        <Field label="">
          <input
            className="ipt"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="输入密码解锁"
          />
        </Field>

        {err ? <div className="err">{err}</div> : null}

        <button className="btn btn_full" disabled={busy} onClick={() => void submit()}>
          {busy ? '处理中…' : mode === 'create' ? '创建钱包' : '导入钱包'}
        </button>
      </main>
    </div>
  );
}

function UnlockPage({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setBusy(true);
    try {
      await chrome.runtime.sendMessage({ method: 'wallet_unlock', params: { password } });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : '解锁失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app">
      <header className="hd">
        <div className="ttl">解锁钱包</div>
        <div className="sub">请输入你的密码</div>
      </header>
      <main className="bd">
        <Field label="密码">
          <input
            className="ipt"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="输入密码"
          />
        </Field>

        {err ? <div className="err">{err}</div> : null}

        <button className="btn btn_full" disabled={busy} onClick={() => void submit()}>
          {busy ? '解锁中…' : '解锁'}
        </button>
      </main>
    </div>
  );
}

function DashboardPage({ state }: { state: PublicState }) {
  const address = state.accounts[state.selectedAccount] || '';
  const [balance, setBalance] = React.useState<string>('—');
  const [networks, setNetworks] = React.useState<NetworkItem[]>([]);
  const [activeTab, setActiveTab] = React.useState<'tokens' | 'defi' | 'nfts' | 'activity'>(
    'tokens',
  );
  const [showChainSheet, setShowChainSheet] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!address) return;
      try {
        const raw = await chrome.runtime.sendMessage({
          method: 'eth_getBalance',
          params: [address, 'latest'],
        });
        if (cancelled) return;
        const eth = ethers.formatEther(raw as string);
        setBalance(`${Number(eth).toFixed(6)} ETH`);
      } catch (e) {
        if (cancelled) return;
        setErr(e instanceof Error ? e.message : '余额获取失败');
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [address, state.chainId]);

  React.useEffect(() => {
    const run = async () => {
      const res = await chrome.runtime.sendMessage({ method: 'wallet_getNetworks' });
      setNetworks(res as any);
    };
    void run();
  }, []);

  const changeChain = async (chainId: string) => {
    await chrome.runtime.sendMessage({ method: 'wallet_setChainId', params: { chainId } });
    setShowChainSheet(false);
    window.location.reload();
  };

  const chainName = networks.find((n) => n.chainId === state.chainId)?.name || state.chainId;

  return (
    <div className="app app_shell">
      <HeaderBar
        chainId={state.chainId}
        networks={networks}
        onOpenChain={() => setShowChainSheet(true)}
        onChangeChain={(v) => void changeChain(v)}
        onOpenSettings={() => {
          window.location.hash = '#/settings';
        }}
      />

      <main className="main">
        <section className="hero">
          <div className="hero_net">{chainName}</div>
          <div className="hero_bal">{balance}</div>
          <div className="hero_addr">{shortAddr(address)}</div>
          {err ? <div className="err">{err}</div> : null}
        </section>

        <section className="panel">
          <div className="tabs">
            <button
              className={`tab ${activeTab === 'tokens' ? 'tab_on' : ''}`}
              onClick={() => setActiveTab('tokens')}
            >
              代币
            </button>
            <button
              className={`tab ${activeTab === 'defi' ? 'tab_on' : ''}`}
              onClick={() => setActiveTab('defi')}
            >
              去中心化金融
            </button>
            <button
              className={`tab ${activeTab === 'nfts' ? 'tab_on' : ''}`}
              onClick={() => setActiveTab('nfts')}
            >
              收藏品
            </button>
            <button
              className={`tab ${activeTab === 'activity' ? 'tab_on' : ''}`}
              onClick={() => setActiveTab('activity')}
            >
              活动
            </button>
          </div>

          <div className="tab_bd">
            {activeTab === 'tokens' ? (
              <div>
                <div className="row_line">
                  <div className="muted">网络</div>
                  <select
                    className="net_sel net_sel_in"
                    value={state.chainId}
                    onChange={(e) => void changeChain(e.target.value)}
                  >
                    {networks.map((n) => (
                      <option key={n.chainId} value={n.chainId}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div style={{ height: 10 }} />
                <div className="tok_list">
                  <div className="tok_item">
                    <div className="tok_l">
                      <div className="tok_sym">ETH</div>
                      <div className="tok_name">原生代币</div>
                    </div>
                    <div className="tok_r">{balance}</div>
                  </div>
                </div>
              </div>
            ) : null}

            {activeTab === 'defi' ? <div className="empty">暂无 DeFi 数据</div> : null}
            {activeTab === 'nfts' ? <div className="empty">暂无收藏品</div> : null}
            {activeTab === 'activity' ? <div className="empty">暂无活动记录</div> : null}
          </div>
        </section>
      </main>

      {showChainSheet ? (
        <div className="sheet_mask" onClick={() => setShowChainSheet(false)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet_hd">
              <div className="sheet_ttl">切换链</div>
              <button className="icon_btn" onClick={() => setShowChainSheet(false)}>
                ✕
              </button>
            </div>
            <div className="sheet_bd">
              {networks.map((n) => (
                <button
                  key={n.chainId}
                  className={`sheet_item ${n.chainId === state.chainId ? 'sheet_item_on' : ''}`}
                  onClick={() => void changeChain(n.chainId)}
                >
                  <div className="sheet_name">{n.name}</div>
                  <div className="sheet_sub">{n.chainId}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TxConfirmPage({ id }: { id: string }) {
  const [pending, setPending] = React.useState<{
    origin: string;
    tx: Record<string, unknown>;
  } | null>(null);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    const run = async () => {
      try {
        const res = await chrome.runtime.sendMessage({
          method: 'wallet_getPendingTx',
          params: { id },
        });
        setPending(res as any);
      } catch (e) {
        setErr(e instanceof Error ? e.message : '加载失败');
      }
    };
    void run();
  }, [id]);

  const respond = async (approved: boolean) => {
    await chrome.runtime.sendMessage({ method: 'wallet_txResult', params: { id, approved } });
    window.close();
  };

  const tx = pending?.tx;
  const to = typeof tx?.to === 'string' ? tx.to : '—';
  const valueHex = typeof tx?.value === 'string' ? tx.value : null;
  const valueEth = valueHex ? ethers.formatEther(BigInt(valueHex)) : null;

  return (
    <div className="app">
      <header className="hd">
        <div className="ttl">确认交易</div>
        <div className="sub">{pending ? pending.origin : '加载中…'}</div>
      </header>
      <main className="bd">
        {err ? <div className="err">{err}</div> : null}
        <div className="card">
          <div className="label">发送到</div>
          <div className="text" style={{ wordBreak: 'break-all' }}>
            {to}
          </div>
          <div style={{ height: 10 }} />
          <div className="label">金额</div>
          <div className="text">{valueEth ? `${Number(valueEth).toFixed(6)} ETH` : '—'}</div>
        </div>

        <div style={{ height: 12 }} />

        <div className="row">
          <button className="btn btn_ghost" onClick={() => void respond(false)}>
            拒绝
          </button>
          <button className="btn" onClick={() => void respond(true)} disabled={!pending}>
            确认
          </button>
        </div>
      </main>
    </div>
  );
}

function SignMessagePage({ id }: { id: string }) {
  const [pending, setPending] = React.useState<{ origin: string; message: string } | null>(
    null,
  );
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    const run = async () => {
      try {
        const res = await chrome.runtime.sendMessage({
          method: 'wallet_getPendingSign',
          params: { id },
        });
        setPending(res as any);
      } catch (e) {
        setErr(e instanceof Error ? e.message : '加载失败');
      }
    };
    void run();
  }, [id]);

  const respond = async (approved: boolean) => {
    await chrome.runtime.sendMessage({
      method: 'wallet_signResult',
      params: { id, approved },
    });
    window.close();
  };

  return (
    <div className="app">
      <header className="hd">
        <div className="ttl">签名请求</div>
        <div className="sub">{pending ? pending.origin : '加载中…'}</div>
      </header>
      <main className="bd">
        {err ? <div className="err">{err}</div> : null}
        <div className="card">
          <div className="label">消息内容</div>
          <div className="text" style={{ wordBreak: 'break-word' }}>
            {pending?.message || '—'}
          </div>
        </div>

        <div style={{ height: 12 }} />

        <div className="row">
          <button className="btn btn_ghost" onClick={() => void respond(false)}>
            拒绝
          </button>
          <button className="btn" onClick={() => void respond(true)} disabled={!pending}>
            签名
          </button>
        </div>
      </main>
    </div>
  );
}

function SettingsPage() {
  return (
    <div className="app">
      <header className="topbar">
        <button className="icon_btn" onClick={() => history.back()} title="返回">
          ←
        </button>
        <div className="topbar_mid">
          <div className="topbar_ttl">设置</div>
        </div>
        <div className="topbar_r" />
      </header>
      <main className="main">
        <div className="panel">
          <div className="tab_bd">
            <div className="empty">设置项占位（后续可加入：清除授权、导出账户等）。</div>
          </div>
        </div>
      </main>
    </div>
  );
}

export function App() {
  const { path, query } = parseHash();
  const [state, setState] = React.useState<PublicState | null>(null);
  const [phrase, setPhrase] = React.useState<string | null>(null);

  if (path === '/connect') {
    const origin = query.get('origin') || '';
    return <ConnectPage origin={origin} />;
  }

  if (path === '/confirm-tx') {
    const id = query.get('id') || '';
    return <TxConfirmPage id={id} />;
  }

  if (path === '/sign-message') {
    const id = query.get('id') || '';
    return <SignMessagePage id={id} />;
  }

  if (path === '/settings') {
    return <SettingsPage />;
  }

  React.useEffect(() => {
    const run = async () => {
      const res = await chrome.runtime.sendMessage({ method: 'wallet_getState' });
      setState(res as PublicState);
    };
    void run();
  }, []);

  if (!state) {
    return (
      <div className="app">
        <header className="hd">
          <div className="ttl">我的钱包</div>
          <div className="sub">加载中…</div>
        </header>
      </div>
    );
  }

  if (!state.hasWallet) {
    return (
      <SetupPage
        onDone={(createdPhrase) => {
          setPhrase(createdPhrase || null);
          void chrome.runtime
            .sendMessage({ method: 'wallet_getState' })
            .then((s: unknown) => setState(s as PublicState));
        }}
      />
    );
  }

  if (!state.isUnlocked) {
    return (
      <UnlockPage
        onDone={() => {
          void chrome.runtime
            .sendMessage({ method: 'wallet_getState' })
            .then((s: unknown) => setState(s as PublicState));
        }}
      />
    );
  }

  if (phrase) {
    return (
      <div className="app">
        <header className="hd">
          <div className="ttl">备份助记词</div>
          <div className="sub">仅显示一次，请妥善保存</div>
        </header>
        <main className="bd">
          <div className="card">
            <div className="label">助记词</div>
            <div className="text" style={{ wordBreak: 'break-word' }}>
              {phrase}
            </div>
          </div>
          <div style={{ height: 12 }} />
          <button className="btn btn_full" onClick={() => setPhrase(null)}>
            我已保存，继续
          </button>
        </main>
      </div>
    );
  }

  return <DashboardPage state={state} />;
}

