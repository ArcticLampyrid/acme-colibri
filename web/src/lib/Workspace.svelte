<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/svelte/tabs";
  import AccessPointDialog from "./access-points/AccessPointDialog.svelte";
  import AccessPointsView from "./access-points/AccessPointsView.svelte";
  import KeyRevealDialog from "./access-points/KeyRevealDialog.svelte";
  import Icon from "./components/Icon.svelte";
  import Notification from "./components/Notification.svelte";
  import { getI18n } from "./i18n/index.svelte";
  import { getStore, type Tab } from "./store.svelte";
  import ZoneProviderDialog from "./zone-providers/ZoneProviderDialog.svelte";
  import ZoneProvidersView from "./zone-providers/ZoneProvidersView.svelte";

  const store = getStore();
  const i18n = getI18n();
</script>

<div class="workspace">
  <div class="page-header">
    <div>
      <h1 class="page-title">{i18n.t("workspace.title")}</h1>
      <p class="secondary">{i18n.t("workspace.subtitle")}</p>
    </div>
    <Button data-variant="ghost" onclick={() => store.load()}>
      <span>{i18n.t("common.refresh")}</span><Icon name="renew" />
    </Button>
  </div>

  {#if store.loadError}
    <Notification kind="error" title={i18n.t("workspace.loadError")}>
      {store.loadError}
      {#snippet actions()}
        <Button data-variant="tertiary" data-size="sm" onclick={() => store.load()}>{i18n.t("common.retry")}</Button>
      {/snippet}
    </Notification>
  {/if}

  <Tabs bind:value={() => store.tab, (next) => next && (store.tab = next as Tab)} class="workspace-tabs">
    <TabsList aria-label={i18n.t("workspace.sections")}>
      <TabsTab value="access-points">
        {i18n.t("workspace.accessPoints")}
        <span class="count" aria-hidden="true">{store.accessPoints.length}</span>
      </TabsTab>
      <TabsTab value="zone-providers">
        {i18n.t("workspace.zoneProviders")}
        <span class="count" aria-hidden="true">{store.zoneProviders.length}</span>
      </TabsTab>
    </TabsList>
    <TabsPanel value="access-points" class="panel"><AccessPointsView /></TabsPanel>
    <TabsPanel value="zone-providers" class="panel"><ZoneProvidersView /></TabsPanel>
  </Tabs>
</div>

<AccessPointDialog />
<ZoneProviderDialog />
<KeyRevealDialog />
