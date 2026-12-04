<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { Field, FieldError, FieldLabel } from "@ui-sdk/svelte/field";
  import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/svelte/password-input";
  import { ApiError, errorMessage, type AuthMode } from "../api";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import type { LoginError } from "./login-error";

  interface Props {
    mode: Exclude<AuthMode, "disabled">;
    loginError: LoginError | null;
  }

  let { mode, loginError }: Props = $props();
  const store = getStore();
  const i18n = getI18n();

  let password = $state("");
  let busy = $state(false);
  // A code, not text, so the message follows a locale change.
  let error = $state<{ code: "invalid" } | { code: "server"; message: string } | null>(null);
  const errorText = $derived(
    error === null ? null : error.code === "invalid" ? i18n.t("auth.invalidPasscode") : error.message,
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    error = null;
    try {
      await store.login(password);
      password = "";
    } catch (e) {
      error = e instanceof ApiError && e.status === 401 ? { code: "invalid" } : { code: "server", message: errorMessage(e) };
    } finally {
      busy = false;
    }
  }
</script>

<section class="tile auth-tile" aria-labelledby="auth-title">
  <h1 id="auth-title" class="page-title">{i18n.t("auth.title")}</h1>
  <p class="secondary">{i18n.t("auth.subtitle")}</p>

  {#if store.expired}
    <Notification kind="warning" title={i18n.t("auth.expiredTitle")}>{i18n.t("auth.expired")}</Notification>
  {/if}
  {#if loginError}
    <Notification kind="error" title={i18n.t("auth.failedTitle")}>
      {i18n.t(loginError === "denied" ? "auth.denied" : "auth.failed")}
    </Notification>
  {/if}

  {#if mode === "oidc"}
    <Button data-variant="primary" data-wide>
      {#snippet render({ props })}
        <a {...props} href="/api/auth/oidc/login">{i18n.t("auth.signInOidc")}</a>
      {/snippet}
    </Button>
  {:else}
    <form class="stack" onsubmit={submit}>
      <Field name="password" invalid={error ? true : undefined}>
        <FieldLabel>{i18n.t("auth.passcode")}</FieldLabel>
        <PasswordInput bind:value={password} required autoComplete="current-password" onValueChange={() => (error = null)}>
          <PasswordInputControl />
          <PasswordInputToggle aria-label={i18n.t("common.showSecret", { field: i18n.t("auth.passcode") })}>
            {#snippet children(state)}<Icon name={state.visible ? "viewOff" : "view"} />{/snippet}
          </PasswordInputToggle>
        </PasswordInput>
        <FieldError match="valueMissing">{i18n.t("auth.passcodeRequired")}</FieldError>
        {#if errorText}<FieldError match>{errorText}</FieldError>{/if}
      </Field>
      <Button type="submit" data-variant="primary" data-wide disabled={busy} focusableWhenDisabled>
        {i18n.t("auth.signIn")}
      </Button>
    </form>
  {/if}
</section>
