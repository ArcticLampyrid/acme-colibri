<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/svelte/select";
  import { errorMessage } from "../api";
  import { getI18n, locales, type Locale } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import Icon from "./Icon.svelte";

  const store = getStore();
  const i18n = getI18n();
  const items = locales.map(({ value, label }) => ({ value, label }));
  const user = $derived(store.session?.user ?? null);
</script>

<header class="shell">
  <span class="shell-brand">
    <strong class="shell-name">{i18n.t("app.name")}</strong>
  </span>
  <div class="shell-actions">
    <Select {items} bind:value={() => i18n.locale, (next) => next && i18n.setLocale(next as Locale)}>
      <SelectTrigger class="shell-control" aria-label={i18n.t("header.language")}>
        <SelectValue />
        <Icon name="chevronDown" />
      </SelectTrigger>
      <SelectContent class="shell-menu">
        {#each items as item (item.value)}
          <SelectItem value={item.value}>
            {item.label}
            <SelectItemIndicator><Icon name="check" /></SelectItemIndicator>
          </SelectItem>
        {/each}
      </SelectContent>
    </Select>
    {#if user}
      <span class="shell-user" title={i18n.t("header.signedInAs", { user })}>{user}</span>
      <Button class="shell-control" onclick={() => store.logout().catch((e) => store.toaster.error(errorMessage(e)))}>{i18n.t("header.signOut")}</Button>
    {/if}
  </div>
</header>
