<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { Toast, ToastClose, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/svelte/toast";
  import { onMount, untrack } from "svelte";
  import type { Fetcher } from "./lib/api";
  import DisabledNotice from "./lib/auth/DisabledNotice.svelte";
  import { takeLoginError } from "./lib/auth/login-error";
  import LoginView from "./lib/auth/LoginView.svelte";
  import Icon from "./lib/components/Icon.svelte";
  import Notification from "./lib/components/Notification.svelte";
  import ShellHeader from "./lib/components/ShellHeader.svelte";
  import { createI18n, setI18n } from "./lib/i18n/index.svelte";
  import { AppStore, setStore } from "./lib/store.svelte";
  import Workspace from "./lib/Workspace.svelte";

  interface Props {
    fetcher?: Fetcher;
  }

  let { fetcher = (input, init) => fetch(input, init) }: Props = $props();
  const store = setStore(new AppStore(untrack(() => fetcher)));
  const i18n = setI18n(createI18n());
  const loginError = takeLoginError();

  onMount(() => {
    store.refreshSession();
  });
</script>

<ShellHeader />

<main class="main">
  {#if store.session === null}
    {#if store.sessionError}
      <div class="tile auth-tile">
        <Notification kind="error" title={i18n.t("auth.sessionError")}>
          {store.sessionError}
          {#snippet actions()}
            <Button data-variant="tertiary" data-size="sm" onclick={() => store.refreshSession()}>
              {i18n.t("common.retry")}
            </Button>
          {/snippet}
        </Notification>
      </div>
    {:else}
      <div class="tile auth-tile loading" role="status">
        <span class="spinner" aria-hidden="true"></span>
        {i18n.t("common.loading")}
      </div>
    {/if}
  {:else if store.session.mode === "disabled"}
    <DisabledNotice />
  {:else if store.session.user === null}
    <LoginView mode={store.session.mode} {loginError} />
  {:else}
    <Workspace />
  {/if}
</main>

<ToastRegion toaster={store.toaster} side="bottom" align="end">
  <Toast>
    <div class="toast-text">
      <ToastTitle />
      <ToastDescription />
    </div>
    <ToastClose data-variant="ghost" data-icon-only aria-label={i18n.t("common.close")}><Icon name="close" /></ToastClose>
  </Toast>
</ToastRegion>
