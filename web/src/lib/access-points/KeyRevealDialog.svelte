<script lang="ts">
  import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/svelte/dialog";
  import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/svelte/tabs";
  import CopyButton from "../components/CopyButton.svelte";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import { acmeClients, type SnippetContext } from "./snippets";

  const store = getStore();
  const i18n = getI18n();

  const credentials = $derived(
    store.reveal && { endpoint: location.origin, username: store.reveal.accessPoint.id, key: store.reveal.key },
  );
  const domain = $derived(store.reveal ? (Object.keys(store.reveal.accessPoint.provides)[0] ?? null) : null);
</script>

<Dialog
  bind:open={() => store.reveal !== null, (open) => !open && (store.reveal = null)}
  dismissible={false}
>
  <DialogBackdrop />
  <!-- Closing discards the only copy of the key, so every way to close it needs a person. -->
  <DialogContent
    class="modal"
    data-size="lg"
    data-agent-confirm={credentials ? i18n.t("keyReveal.discardAgent", { id: credentials.username }) : undefined}
  >
    {#if credentials}
      <div class="modal-header">
        <DialogTitle class="modal-title">{i18n.t("keyReveal.title", { id: credentials.username })}</DialogTitle>
        <DialogDescription class="secondary">{i18n.t("keyReveal.description")}</DialogDescription>
        <DialogClose class="modal-close" data-variant="ghost" data-icon-only aria-label={i18n.t("common.close")}>
          <Icon name="close" />
        </DialogClose>
      </div>
      <div class="modal-body">
        <Notification kind="warning" title={i18n.t("keyReveal.warningTitle")}>{i18n.t("keyReveal.warning")}</Notification>
        <div class="stack" data-agent-hidden>
          <dl class="credentials">
            <div class="credential">
              <dt>{i18n.t("keyReveal.endpoint")}</dt>
              <dd><code class="mono">{credentials.endpoint}</code></dd>
              <CopyButton value={credentials.endpoint} label={i18n.t("keyReveal.copyEndpoint")} />
            </div>
            <div class="credential">
              <dt>{i18n.t("keyReveal.username")}</dt>
              <dd><code class="mono">{credentials.username}</code></dd>
              <CopyButton value={credentials.username} label={i18n.t("keyReveal.copyUsername")} />
            </div>
            <div class="credential" data-emphasis>
              <dt>{i18n.t("keyReveal.password")}</dt>
              <dd><code class="mono secret-value">{credentials.key}</code></dd>
              <CopyButton value={credentials.key} label={i18n.t("keyReveal.copyKey")} text={i18n.t("common.copy")} />
            </div>
          </dl>

          {#if domain === null}
            <Notification kind="info" title={i18n.t("keyReveal.noDomainsTitle")}>{i18n.t("keyReveal.noDomains")}</Notification>
          {:else}
            {const context = $derived<SnippetContext>({ ...credentials, domain })}
            <Tabs defaultValue={acmeClients[0]!.id} class="client-tabs">
              <TabsList aria-label={i18n.t("keyReveal.clients")}>
                {#each acmeClients as client (client.id)}
                  <TabsTab value={client.id}>{client.name}</TabsTab>
                {/each}
              </TabsList>
              {#each acmeClients as client (client.id)}
                {const snippet = $derived(client.build(context))}
                <TabsPanel value={client.id} class="client-panel">
                  <div class="snippet-head">
                    <p class="helper">{i18n.t(client.note)} {i18n.t("keyReveal.exampleNote")}</p>
                    <CopyButton value={snippet} label={i18n.t("keyReveal.copySnippet", { client: client.name })} />
                  </div>
                  <pre class="snippet">{snippet}</pre>
                </TabsPanel>
              {/each}
            </Tabs>
          {/if}
        </div>
      </div>
      <div class="modal-footer" data-single>
        <DialogClose data-variant="primary">{i18n.t("keyReveal.done")}</DialogClose>
      </div>
    {/if}
  </DialogContent>
</Dialog>
