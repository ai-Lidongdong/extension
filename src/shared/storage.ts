export type StoredStateV1 = {
  v: 1;
  encryptedSeed?: unknown;
  accounts: string[];
  selectedAccount: number;
  currentChainId: string;
  permittedOrigins: Record<string, boolean>;
};

const storageKey = 'wallet_state_v1';

export async function loadState(): Promise<StoredStateV1> {
  const raw = await chrome.storage.local.get(storageKey);
  const state = raw[storageKey] as StoredStateV1 | undefined;
  if (state && state.v === 1) return state;

  return {
    v: 1,
    encryptedSeed: undefined,
    accounts: [],
    selectedAccount: 0,
    currentChainId: '0x1',
    permittedOrigins: {},
  };
}

export async function saveState(state: StoredStateV1) {
  await chrome.storage.local.set({ [storageKey]: state });
}

