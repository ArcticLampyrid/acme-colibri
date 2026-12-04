<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { Input, InputClear, InputGroup } from "@ui-sdk/svelte/input";
  import type { AccessPoint, KeyReveal } from "../api";
  import ConfirmAlert from "../components/ConfirmAlert.svelte";
  import CopyButton from "../components/CopyButton.svelte";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";

  const store = getStore();
  const i18n = getI18n();
  let filter = $state("");
  let heading = $state<HTMLElement>();

  const knownZones = $derived(new Set(store.zoneProviders.map((z) => z.id)));
  const matches = (ap: AccessPoint, query: string) =>
    [ap.id, ...Object.entries(ap.provides).flat()].some((text) => text.toLowerCase().includes(query));
  const visible = $derived(store.accessPoints.filter((ap) => matches(ap, filter.trim().toLowerCase())));

  function createProviderFirst() {
    store.tab = "zone-providers";
    store.zoneProviderTarget = { mode: "create" };
  }

  function removed(ap: AccessPoint) {
    store.removeAccessPoint(ap.id);
    store.toaster.success(i18n.t("accessPoints.deleted", { id: ap.id }));
    heading?.focus();
  }
</script>

<div class="panel-toolbar">
  <h2 class="panel-title" tabindex="-1" bind:this={heading}>{i18n.t("workspace.accessPoints")}</h2>
  <InputGroup class="search">
    <Input type="search" bind:value={filter} aria-label={i18n.t("accessPoints.filter")} placeholder={i18n.t("accessPoints.filter")} />
    <InputClear data-variant="ghost" data-icon-only aria-label={i18n.t("accessPoints.clearFilter")}><Icon name="close" /></InputClear>
  </InputGroup>
  <Button
    data-variant="primary"
    disabled={store.zoneProviders.length === 0}
    focusableWhenDisabled
    onclick={() => (store.accessPointTarget = { mode: "create" })}
  >
    <span>{i18n.t("accessPoints.new")}</span><Icon name="add" />
  </Button>
</div>

{#if !store.loading && store.zoneProviders.length === 0}
  <Notification kind="info" title={i18n.t("accessPoints.needProviderTitle")}>
    {i18n.t("accessPoints.needProvider")}
    {#snippet actions()}
      <Button data-variant="tertiary" data-size="sm" disabled={store.providerTypes.length === 0} onclick={createProviderFirst}>
        {i18n.t("accessPoints.createProvider")}
      </Button>
    {/snippet}
  </Notification>
{/if}

{#if store.accessPoints.length === 0}
  <p class="empty">{i18n.t("accessPoints.empty")}</p>
{:else if visible.length === 0}
  <p class="empty">{i18n.t("accessPoints.noMatch")}</p>
{:else}
  <table class="data-table">
    <thead>
      <tr>
        <th scope="col">{i18n.t("accessPoints.colId")}</th>
        <th scope="col">{i18n.t("accessPoints.colDomains")}</th>
        <th scope="col">{i18n.t("common.created")}</th>
        <th scope="col">{i18n.t("common.updated")}</th>
        <th scope="col"><span class="visually-hidden">{i18n.t("common.actions")}</span></th>
      </tr>
    </thead>
    <tbody>
      {#each visible as ap (ap.id)}
        <tr>
          <th scope="row" data-label={i18n.t("accessPoints.colId")}>
            <span class="id-cell">
              <code class="mono">{ap.id}</code>
              <CopyButton value={ap.id} label={i18n.t("accessPoints.copyId", { id: ap.id })} />
            </span>
          </th>
          <td data-label={i18n.t("accessPoints.colDomains")}>
            <ul class="mapping-list">
              {#each Object.entries(ap.provides) as [suffix, zoneId] (suffix)}
                <li>
                  <code class="mono">{suffix}</code>
                  <span aria-hidden="true">→</span>
                  <span class="tag" data-tone={knownZones.has(zoneId) ? "blue" : "red"}>
                    {zoneId}{knownZones.has(zoneId) ? "" : ` (${i18n.t("accessPoints.missingProvider")})`}
                  </span>
                </li>
              {:else}
                <li class="helper">{i18n.t("accessPoints.noDomains")}</li>
              {/each}
            </ul>
          </td>
          <td data-label={i18n.t("common.created")}>
            <time datetime={ap.createdAt} title={ap.createdAt}>{i18n.formatDate(ap.createdAt)}</time>
          </td>
          <td data-label={i18n.t("common.updated")}>
            <time datetime={ap.updatedAt} title={ap.updatedAt}>{i18n.formatDate(ap.updatedAt)}</time>
          </td>
          <td class="row-actions">
            <Button
              data-variant="ghost"
              data-size="sm"
              aria-label={i18n.t("accessPoints.editFor", { id: ap.id })}
              onclick={() => (store.accessPointTarget = { mode: "edit", accessPoint: ap })}
            >
              {i18n.t("common.edit")}
            </Button>
            <ConfirmAlert
              trigger={i18n.t("accessPoints.rotate")}
              triggerLabel={i18n.t("accessPoints.rotateFor", { id: ap.id })}
              title={i18n.t("accessPoints.rotateTitle", { id: ap.id })}
              description={i18n.t("accessPoints.rotateBody")}
              confirm={i18n.t("accessPoints.rotateConfirm")}
              confirmVariant="primary"
              agentConfirm={i18n.t("accessPoints.rotateAgent", { id: ap.id })}
              action={() => store.rotateKey(ap.id)}
              onDone={(reveal: KeyReveal) => store.revealKey(reveal)}
            />
            <ConfirmAlert
              trigger={i18n.t("common.delete")}
              triggerLabel={i18n.t("accessPoints.deleteFor", { id: ap.id })}
              triggerVariant="danger-ghost"
              title={i18n.t("accessPoints.deleteTitle", { id: ap.id })}
              description={i18n.t("accessPoints.deleteBody")}
              confirm={i18n.t("accessPoints.deleteConfirm")}
              agentConfirm={i18n.t("accessPoints.deleteAgent", { id: ap.id })}
              action={() => store.api.deleteAccessPoint(ap.id)}
              onDone={() => removed(ap)}
            />
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
{/if}
