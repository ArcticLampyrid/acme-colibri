<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import Icon from "./Icon.svelte";

  interface Props {
    value: string;
    label: string;
    text?: string;
  }

  let { value, label, text }: Props = $props();
  const store = getStore();
  const i18n = getI18n();

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      store.toaster.success(i18n.t("common.copied"));
    } catch {
      store.toaster.error(i18n.t("common.copyFailed"));
    }
  }
</script>

{#if text}
  <Button data-variant="tertiary" data-size="sm" onclick={copy} aria-label={label}>
    <Icon name="copy" /><span>{text}</span>
  </Button>
{:else}
  <Button data-variant="ghost" data-size="sm" data-icon-only onclick={copy} aria-label={label} title={label}>
    <Icon name="copy" />
  </Button>
{/if}
