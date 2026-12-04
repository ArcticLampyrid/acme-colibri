<script lang="ts">
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";

  const i18n = getI18n();
  const options = [
    { label: "auth.disabledOidc", vars: ["OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET"] },
    { label: "auth.disabledOidcAllow", vars: ["OIDC_ALLOWED_EMAILS", "OIDC_ALLOWED_GROUPS"] },
    { label: "auth.disabledPasscode", vars: ["ADMIN_PASSWORD"] },
  ] as const;
</script>

<section class="tile auth-tile" aria-labelledby="disabled-title">
  <h1 id="disabled-title" class="page-title">{i18n.t("auth.disabledTitle")}</h1>
  <Notification kind="warning" title={i18n.t("auth.disabledTitle")}>{i18n.t("auth.disabledBody")}</Notification>
  <dl class="key-values">
    {#each options as option (option.label)}
      <dt>{i18n.t(option.label)}</dt>
      <dd>
        {#each option.vars as name (name)}<code class="tag" data-tone="gray">{name}</code>{/each}
      </dd>
    {/each}
  </dl>
  <p class="helper">{i18n.t("auth.disabledOidcWarning")}</p>
</section>
