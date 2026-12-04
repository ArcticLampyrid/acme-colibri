<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    kind: "error" | "warning" | "info" | "success";
    title: string;
    children?: Snippet;
    actions?: Snippet;
  }

  let { kind, title, children, actions }: Props = $props();
</script>

<div class="notification" data-kind={kind} role={kind === "error" ? "alert" : "status"}>
  <div class="notification-text">
    <strong class="notification-title">{title}</strong>
    {#if children}<span class="notification-body">{@render children()}</span>{/if}
  </div>
  {#if actions}<div class="notification-actions">{@render actions()}</div>{/if}
</div>
