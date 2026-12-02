import { Connection, PublicKey } from '@solana/web3.js';
import { asRecord, ProviderError, type DataMode, type EvidenceBook, type Grounded } from './evidence.js';
import { fixtureAccountOwners, fixtureLargestAccounts, fixtureMint, SNAPSHOT_OBSERVED_AT } from './snapshot.js';
import { NVDAX_MINT, resolveToken } from './tokens.js';

const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

export const DEFAULT_SOLANA_RPC_URL = 'https://api.mainnet-beta.solana.com';

export interface MintInfo {
  mint: string;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  decimals: number;
  supply: string;
  program: 'spl-token' | 'spl-token-2022';
}

export interface HolderConcentration {
  top10Pct: number | null;
  method: 'largest_token_account_owners';
  sampleSize: number;
}

interface Options {
  mode: DataMode;
  rpcUrl: string;
  fetch: typeof globalThis.fetch;
  evidence: EvidenceBook;
}

interface LargestAccount {
  address: string;
  amount: string;
  decimals: number;
}

type MintResult = Grounded<MintInfo>;

export class SolanaRpcClient {
  private readonly connection: Connection | undefined;
  private readonly endpoint: string;
  private readonly mints = new Map<string, Promise<MintResult>>();
  private readonly concentrations = new Map<string, Promise<Grounded<HolderConcentration>>>();

  constructor(private readonly options: Options) {
    if (options.mode === 'SNAPSHOT') {
      this.endpoint = 'snapshot://solana-rpc';
      return;
    }

    let endpoint: URL;
    try {
      endpoint = new URL(options.rpcUrl);
    } catch {
      throw new Error('SOLANA_RPC_URL must be a valid RPC URL.');
    }
    if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash) {
      throw new Error('SOLANA_RPC_URL must be an HTTP(S) RPC endpoint without user information or a fragment.');
    }
    const path = endpoint.pathname === '/' ? '' : '/[redacted-path]';
    const query = endpoint.search ? '?[redacted-query]' : '';
    this.endpoint = endpoint.origin + path + query;
    const fetchWithTimeout: typeof globalThis.fetch = (input, init) => options.fetch(input, {
      ...init, signal: AbortSignal.timeout(6500), redirect: 'error',
    });
    this.connection = new Connection(options.rpcUrl, {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: fetchWithTimeout,
    });
  }

  fetchMint(mint: string): Promise<MintResult> {
    mint = resolveToken(mint).mint;
    const cached = this.mints.get(mint);
    if (cached) return cached;
    const pending = this.loadMint(mint);
    this.mints.set(mint, pending);
    return pending;
  }

  fetchHolderConcentration(mint: string, mintInfo?: MintResult | MintInfo): Promise<Grounded<HolderConcentration>> {
    mint = resolveToken(mint).mint;
    const cached = this.concentrations.get(mint);
    if (cached) return cached;
    const pending = this.loadHolderConcentration(mint, mintInfo);
    this.concentrations.set(mint, pending);
    return pending;
  }

  private async loadMint(mint: string): Promise<MintResult> {
    let raw: unknown;
    let program: MintInfo['program'] = 'spl-token';
    let path = '$.result.value.data.parsed.info';

    if (this.connection) {
      let rpcResult: Awaited<ReturnType<Connection['getParsedAccountInfo']>>;
      try {
        rpcResult = await this.connection.getParsedAccountInfo(new PublicKey(mint));
      } catch {
        throw new ProviderError('Solana RPC mint data unavailable.', [this.cite('$', null)]);
      }

      const account = rpcResult.value;
      const owner = account?.owner.toBase58();
      const data = account && !Buffer.isBuffer(account.data) ? account.data : null;
      const parsed = asRecord(data?.parsed);
      if (!account || account.executable || (owner !== TOKEN_PROGRAM && owner !== TOKEN_2022_PROGRAM) || parsed?.type !== 'mint') {
        const value = account ? { owner, executable: account.executable } : null;
        const citations = account
          ? [
              this.cite('$.result.value.owner', value?.owner ?? null),
              this.cite('$.result.value.executable', value?.executable ?? null),
              this.cite('$.result.value.data.parsed.type', parsed?.type ?? null),
            ]
          : [this.cite('$.result.value', null)];
        throw new ProviderError('Solana account is not an initialized token mint.', citations);
      }
      program = owner === TOKEN_2022_PROGRAM ? 'spl-token-2022' : 'spl-token';
      raw = parsed.info;
    } else {
      raw = fixtureMint(mint);
      if (mint === NVDAX_MINT) program = 'spl-token-2022';
      if (raw === null) path = '$.result.value';
    }

    const citationIds = [this.cite(path, raw ?? null)];
    const info = asRecord(raw);
    if (
      !info || info.isInitialized !== true ||
      !this.isAuthority(info.mintAuthority) || !this.isAuthority(info.freezeAuthority) ||
      typeof info.decimals !== 'number' || !Number.isInteger(info.decimals) || info.decimals < 0 || info.decimals > 255 ||
      typeof info.supply !== 'string' || !/^\d+$/.test(info.supply)
    ) {
      throw new ProviderError('Verified Solana mint information is unavailable.', citationIds);
    }

    return {
      value: {
        mint, program, mintAuthority: info.mintAuthority, freezeAuthority: info.freezeAuthority,
        decimals: info.decimals, supply: info.supply,
      },
      citationIds,
    };
  }

  private async loadHolderConcentration(mint: string, mintInfo?: MintResult | MintInfo): Promise<Grounded<HolderConcentration>> {
    const groundedMint = mintInfo && 'value' in mintInfo && mintInfo.value.mint === mint
      ? mintInfo
      : await this.fetchMint(mint);
    const supply = BigInt(groundedMint.value.supply);
    if (supply === 0n) {
      return {
        value: { top10Pct: null, method: 'largest_token_account_owners', sampleSize: 0 },
        citationIds: groundedMint.citationIds,
      };
    }

    let accounts: LargestAccount[];
    let minContextSlot: number | undefined;
    if (this.connection) {
      try {
        const result = await this.connection.getTokenLargestAccounts(new PublicKey(mint));
        accounts = result.value.map(account => ({ ...account, address: account.address.toBase58() }));
        minContextSlot = result.context.slot;
      } catch {
        throw new ProviderError('Solana RPC largest token accounts unavailable.', [this.cite('$', null)]);
      }
    } else {
      accounts = fixtureLargestAccounts(mint);
    }

    const citationIds = [...groundedMint.citationIds, this.cite('$.result.value', accounts)];
    if (!accounts.length) {
      return { value: { top10Pct: null, method: 'largest_token_account_owners', sampleSize: 0 }, citationIds };
    }
    if (new Set(accounts.map(account => account.address)).size !== accounts.length) {
      throw new ProviderError('Solana RPC returned duplicate sampled token accounts.', citationIds);
    }

    const owners = this.connection
      ? await this.loadAccountOwners(mint, accounts, minContextSlot, citationIds)
      : fixtureAccountOwners(mint, accounts);
    if (!this.connection) {
      citationIds.push(this.cite('$.result.value', owners));
    }
    const totals = new Map<string, bigint>();
    for (const ownerAccount of owners) {
      const owner = ownerAccount?.owner;
      const amount = asRecord(ownerAccount?.tokenAmount);
      if (
        ownerAccount?.mint !== mint || typeof owner !== 'string' || !this.isAuthority(owner) ||
        typeof amount?.amount !== 'string' || !/^\d+$/.test(amount.amount) || amount.decimals !== groundedMint.value.decimals
      ) {
        throw new ProviderError('A sampled Solana token account owner or balance could not be verified.', citationIds);
      }
      totals.set(owner, (totals.get(owner) ?? 0n) + BigInt(amount.amount));
    }

    const balances = [...totals.values()].sort((first, second) => first === second ? 0 : first > second ? -1 : 1);
    if (balances.reduce((total, amount) => total + amount, 0n) > supply) {
      throw new ProviderError('Sampled balances exceed the observed Solana mint supply.', citationIds);
    }
    const sum = balances.slice(0, 10).reduce((total, amount) => total + amount, 0n);
    const top10Pct = Number(sum * 1_000_000_000n / supply) / 10_000_000;
    const calculationId = this.options.evidence.record({
      source: 'GeckoGuard Calculation',
      endpoint: 'geckoguard://calculations/top-holder-concentration',
      jsonPath: '$',
      rawExcerpt: {
        method: 'Sum verified token balances per owner across sampled accounts, sort owners by sum, then divide the largest ten owner balances by the observed mint supply.',
        rounding: 'floor to seven decimal places',
        sampleSize: accounts.length,
        sampledTopTenOwnersRawBalance: sum.toString(),
        mintRawSupply: supply.toString(),
        top10Pct,
        inputCitationIds: [...citationIds],
      },
    });
    citationIds.push(calculationId);
    return {
      value: { top10Pct, method: 'largest_token_account_owners', sampleSize: accounts.length },
      citationIds,
    };
  }

  private async loadAccountOwners(
    mint: string, accounts: LargestAccount[], minContextSlot: number | undefined, citationIds: string[],
  ): Promise<(Record<string, unknown> | undefined)[]> {
    if (!this.connection) throw new ProviderError('Solana RPC unavailable.', citationIds);
    let result: Awaited<ReturnType<Connection['getMultipleParsedAccounts']>>;
    try {
      result = await this.connection.getMultipleParsedAccounts(
        accounts.map(account => new PublicKey(account.address)), { commitment: 'confirmed', minContextSlot },
      );
    } catch {
      throw new ProviderError('Solana RPC sampled token account owners unavailable.', [...citationIds, this.cite('$', null)]);
    }

    if (result.value.length !== accounts.length) {
      citationIds.push(this.cite('$.result.value', null));
      throw new ProviderError('Solana RPC sampled token account response was incomplete.', citationIds);
    }
    return result.value.map((account, index) => {
      const program = account?.owner.toBase58();
      const parsed = account && !Buffer.isBuffer(account.data) ? asRecord(account.data.parsed) : undefined;
      const info = asRecord(parsed?.info);
      citationIds.push(this.cite('$.result.value[' + index + '].data.parsed.info', info ?? null));
      return account && !account.executable && (program === TOKEN_PROGRAM || program === TOKEN_2022_PROGRAM)
        && parsed?.type === 'account' && info?.mint === mint ? info : undefined;
    });
  }
  private isAuthority(value: unknown): value is string | null {
    if (value === null) return true;
    if (typeof value !== 'string') return false;
    try {
      return new PublicKey(value).toBase58() === value;
    } catch {
      return false;
    }
  }

  private cite(jsonPath: string, rawExcerpt: unknown): string {
    return this.options.evidence.record({
      source: 'Solana RPC', endpoint: this.endpoint, jsonPath, rawExcerpt,
      ...(this.options.mode === 'SNAPSHOT' ? { fetchedAt: SNAPSHOT_OBSERVED_AT } : {}),
    });
  }
}
