import { getContext, setContext } from "svelte";
import { createToaster } from "@ui-sdk/svelte/toast";
import {
  ApiError,
  createApi,
  type Api,
  errorMessage,
  type AccessPoint,
  type Fetcher,
  type KeyReveal,
  type ProviderType,
  type Session,
  type ZoneProvider,
  type ZoneProviderCreate,
  type ZoneProviderPatch,
} from "./api";

export type Tab = "access-points" | "zone-providers";
export type ZoneProviderTarget = { mode: "create" } | { mode: "edit"; provider: ZoneProvider };
export type AccessPointTarget = { mode: "create" } | { mode: "edit"; accessPoint: AccessPoint };

type Entity = { id: string };
const upsert = <T extends Entity>(list: readonly T[], item: T): T[] =>
  [...list.filter((x) => x.id !== item.id), item].sort((a, b) => a.id.localeCompare(b.id));
const without = <T extends Entity>(list: readonly T[], id: string): T[] => list.filter((x) => x.id !== id);

export class AppStore {
  session = $state.raw<Session | null>(null);
  sessionError = $state.raw<string | null>(null);
  expired = $state.raw(false);

  providerTypes = $state.raw<readonly ProviderType[]>([]);
  zoneProviders = $state.raw<readonly ZoneProvider[]>([]);
  accessPoints = $state.raw<readonly AccessPoint[]>([]);
  loading = $state.raw(false);
  loadError = $state.raw<string | null>(null);

  tab = $state.raw<Tab>("access-points");
  zoneProviderTarget = $state.raw<ZoneProviderTarget | null>(null);
  accessPointTarget = $state.raw<AccessPointTarget | null>(null);
  // The only place a plaintext Access Key lives; cleared when its dialog closes.
  reveal = $state.raw<KeyReveal | null>(null);

  readonly toaster = createToaster();
  readonly api: Api;
  // Bumped whenever the signed-in session changes; responses that started before are dropped.
  private epoch = 0;
  private loads = 0;

  constructor(fetcher: Fetcher) {
    this.api = createApi(fetcher, () => this.endSession(true));
  }

  private live() {
    const epoch = this.epoch;
    return () => epoch === this.epoch;
  }

  private endSession(expired: boolean) {
    this.epoch++;
    if (this.session) this.session = { ...this.session, user: null };
    this.expired = expired;
    this.providerTypes = [];
    this.zoneProviders = [];
    this.accessPoints = [];
    this.loadError = null;
    this.zoneProviderTarget = null;
    this.accessPointTarget = null;
    this.reveal = null;
  }

  private async applySession(session: Session) {
    this.session = session;
    this.sessionError = null;
    if (session.user) await this.load();
  }

  async refreshSession() {
    const live = this.live();
    try {
      const session = await this.api.session();
      if (live()) await this.applySession(session);
    } catch (e) {
      if (live()) this.sessionError = errorMessage(e);
    }
  }

  // A failed session read after a valid passcode reaches the sign-in form instead of leaving it as it was.
  async login(password: string) {
    await this.api.login(password);
    this.epoch++;
    this.expired = false;
    const live = this.live();
    const session = await this.api.session();
    if (live()) await this.applySession(session);
  }

  async logout() {
    await this.api.logout();
    this.endSession(false);
  }

  async load() {
    const live = this.live();
    const load = ++this.loads;
    const latest = () => live() && load === this.loads;
    this.loading = true;
    try {
      const [types, zoneProviders, accessPoints] = await Promise.all([
        this.api.providerTypes(),
        this.api.zoneProviders(),
        this.api.accessPoints(),
      ]);
      if (!latest()) return;
      this.providerTypes = types;
      this.zoneProviders = zoneProviders;
      this.accessPoints = accessPoints;
      this.loadError = null;
    } catch (e) {
      if (latest() && !(e instanceof ApiError && e.status === 401)) this.loadError = errorMessage(e);
    } finally {
      if (load === this.loads) this.loading = false;
    }
  }

  async createZoneProvider(input: ZoneProviderCreate) {
    const live = this.live();
    const created = await this.api.createZoneProvider(input);
    if (live()) this.zoneProviders = upsert(this.zoneProviders, created);
  }

  async updateZoneProvider(id: string, patch: ZoneProviderPatch) {
    const live = this.live();
    const updated = await this.api.updateZoneProvider(id, patch);
    if (live()) this.zoneProviders = upsert(this.zoneProviders, updated);
  }

  async deleteZoneProvider(id: string) {
    const live = this.live();
    try {
      await this.api.deleteZoneProvider(id);
    } catch (e) {
      // 409: an access point this client did not know about uses the provider.
      if (e instanceof ApiError && e.status === 409) {
        const accessPoints = await this.api.accessPoints().catch(() => null);
        if (accessPoints && live()) this.accessPoints = accessPoints;
      }
      throw e;
    }
  }

  // Removal is separate from deletion so a row's confirm dialog can close before its row unmounts.
  removeZoneProvider(id: string) {
    this.zoneProviders = without(this.zoneProviders, id);
  }

  async createAccessPoint(id: string, provides: Record<string, string>) {
    const live = this.live();
    const result = await this.api.createAccessPoint(id, provides);
    if (live()) this.accessPoints = upsert(this.accessPoints, result.accessPoint);
    return result;
  }

  async updateAccessPoint(id: string, provides: Record<string, string>) {
    const live = this.live();
    const updated = await this.api.updateAccessPoint(id, provides);
    if (live()) this.accessPoints = upsert(this.accessPoints, updated);
  }

  async rotateKey(id: string) {
    const live = this.live();
    const result = await this.api.rotateKey(id);
    if (live()) this.accessPoints = upsert(this.accessPoints, result.accessPoint);
    return result;
  }

  removeAccessPoint(id: string) {
    this.accessPoints = without(this.accessPoints, id);
  }

  // A key that arrives after sign-out is dropped, so the next session never sees it.
  revealKey(reveal: KeyReveal) {
    if (this.session?.user) this.reveal = reveal;
  }
}

const key = Symbol("store");
export const setStore = (store: AppStore) => setContext(key, store);
export const getStore = () => getContext<AppStore>(key);
