<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import type { ZoneProvider } from "../api";
  import ConfirmAlert from "../components/ConfirmAlert.svelte";
  import CopyButton from "../components/CopyButton.svelte";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import { publicConfigEntries } from "./fields";

  const store = getStore();
  const i18n = getI18n();
  let heading = $state<HTMLElement>();

  const typeMap = $derived(new Map(store.providerTypes.map((t) => [t.type, t])));
  const usersOf = (id: string) =>
    store.accessPoints.filter((ap) => Object.values(ap.provides).includes(id)).map((ap) => ap.id);

  function removed(provider: ZoneProvider) {
    store.removeZoneProvider(provider.id);
    store.toaster.success(i18n.t("zoneProviders.deleted", { id: provider.id }));
    heading?.focus();
  }
</script>

<div class="panel-toolbar">
  <h2 class="panel-title" tabindex="-1" bind:this={heading}>{i18n.t("workspace.zoneProviders")}</h2>
  <Button
    data-variant="primary"
    disabled={store.providerTypes.length === 0}
    focusableWhenDisabled
    onclick={() => (store.zoneProviderTarget = { mode: "create" })}
  >
    <span>{i18n.t("zoneProviders.new")}</span><Icon name="add" />
  </Button>
</div>

{#if !store.loading && store.providerTypes.length === 0}
  <Notification kind="warning" title={i18n.t("zoneProviders.noTypes")} />
{/if}

{#if store.zoneProviders.length === 0}
  <p class="empty">{i18n.t("zoneProviders.empty")}</p>
{:else}
  <table class="data-table">
    <thead>
      <tr>
        <th scope="col">{i18n.t("zoneProviders.colId")}</th>
        <th scope="col">{i18n.t("zoneProviders.colType")}</th>
        <th scope="col">{i18n.t("zoneProviders.colConfig")}</th>
        <th scope="col">{i18n.t("zoneProviders.colUsedBy")}</th>
        <th scope="col">{i18n.t("common.updated")}</th>
        <th scope="col"><span class="visually-hidden">{i18n.t("common.actions")}</span></th>
      </tr>
    </thead>
    <tbody>
      {#each store.zoneProviders as provider (provider.id)}
        {const typeDef = $derived(typeMap.get(provider.type))}
        {const users = $derived(usersOf(provider.id))}
        <tr>
          <th scope="row" data-label={i18n.t("zoneProviders.colId")}>
            <span class="id-cell">
              <code class="mono">{provider.id}</code>
              <CopyButton value={provider.id} label={i18n.t("zoneProviders.copyId", { id: provider.id })} />
            </span>
          </th>
          <td data-label={i18n.t("zoneProviders.colType")}>
            <span class="tag" data-tone="blue">{typeDef?.label || provider.type}</span>
            {#if !typeDef}<span class="tag" data-tone="red">{i18n.t("zoneProviders.unknownType")}</span>{/if}
          </td>
          <td data-label={i18n.t("zoneProviders.colConfig")}>
            <dl class="config-list">
              {#each publicConfigEntries(provider.config, typeDef) as entry (entry.key)}
                <div><dt>{entry.label}</dt><dd><code class="mono">{entry.value}</code></dd></div>
              {/each}
            </dl>
            <span class="helper">{i18n.t("zoneProviders.secretsStored")}</span>
          </td>
          <td data-label={i18n.t("zoneProviders.colUsedBy")}>
            {#each users as user (user)}
              <code class="tag" data-tone="gray">{user}</code>
            {:else}
              <span class="helper">{i18n.t("zoneProviders.notUsed")}</span>
            {/each}
          </td>
          <td data-label={i18n.t("common.updated")}>
            <time datetime={provider.updatedAt} title={provider.updatedAt}>{i18n.formatDate(provider.updatedAt)}</time>
          </td>
          <td class="row-actions">
            <Button
              data-variant="ghost"
              data-size="sm"
              aria-label={i18n.t("zoneProviders.editFor", { id: provider.id })}
              onclick={() => (store.zoneProviderTarget = { mode: "edit", provider })}
            >
              {i18n.t("common.edit")}
            </Button>
            <ConfirmAlert
              trigger={i18n.t("common.delete")}
              triggerLabel={i18n.t("zoneProviders.deleteFor", { id: provider.id })}
              triggerVariant="danger-ghost"
              title={i18n.t("zoneProviders.deleteTitle", { id: provider.id })}
              description={i18n.t("zoneProviders.deleteBody")}
              confirm={i18n.t("zoneProviders.deleteConfirm")}
              agentConfirm={i18n.t("zoneProviders.deleteAgent", { id: provider.id })}
              action={() => store.deleteZoneProvider(provider.id)}
              onDone={() => removed(provider)}
            >
              {#if users.length > 0}
                <Notification kind="warning" title={i18n.t("zoneProviders.colUsedBy")}>
                  {i18n.t("zoneProviders.deleteInUse", { ids: users.join(", ") })}
                </Notification>
              {/if}
            </ConfirmAlert>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}
