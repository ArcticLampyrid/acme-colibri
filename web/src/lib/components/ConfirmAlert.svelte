<script lang="ts" generics="T">
  import {
    AlertDialog,
    AlertDialogBackdrop,
    AlertDialogClose,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle,
    AlertDialogTrigger,
  } from "@ui-sdk/svelte/alert-dialog";
  import type { Snippet } from "svelte";
  import { errorMessage } from "../api";
  import { getI18n } from "../i18n/index.svelte";
  import Notification from "./Notification.svelte";

  interface Props {
    trigger: string;
    triggerLabel: string;
    triggerVariant?: "ghost" | "danger-ghost";
    title: string;
    description: string;
    confirm: string;
    confirmVariant?: "primary" | "danger";
    agentConfirm: string;
    action: () => Promise<T>;
    onDone: (result: T) => void;
    children?: Snippet;
  }

  let {
    trigger,
    triggerLabel,
    triggerVariant = "ghost",
    title,
    description,
    confirm,
    confirmVariant = "danger",
    agentConfirm,
    action,
    onDone,
    children,
  }: Props = $props();
  const i18n = getI18n();

  let error = $state<string | null>(null);
  let outcome: { result: T } | null = null;

  async function run() {
    error = null;
    try {
      outcome = { result: await action() };
    } catch (e) {
      error = errorMessage(e);
      throw e;
    }
  }

  // Runs after the close finishes, so focus is back on the trigger before the caller changes the page.
  function finish(open: boolean) {
    if (open || !outcome) return;
    const { result } = outcome;
    outcome = null;
    onDone(result);
  }
</script>

<AlertDialog
  onOpenChange={(open) => {
    if (open) error = null;
  }}
  onOpenChangeComplete={finish}
>
  <AlertDialogTrigger aria-label={triggerLabel} data-variant={triggerVariant} data-size="sm">{trigger}</AlertDialogTrigger>
  <AlertDialogBackdrop />
  <AlertDialogContent class="modal" data-tone={confirmVariant}>
    <div class="modal-header">
      <AlertDialogTitle class="modal-title">{title}</AlertDialogTitle>
    </div>
    <div class="modal-body">
      <AlertDialogDescription>{description}</AlertDialogDescription>
      {@render children?.()}
      {#if error}
        <Notification kind="error" title={i18n.t("common.error")}>{error}</Notification>
      {/if}
    </div>
    <div class="modal-footer">
      <AlertDialogClose data-variant="secondary">{i18n.t("common.cancel")}</AlertDialogClose>
      <AlertDialogClose value="confirm" data-variant={confirmVariant} data-agent-confirm={agentConfirm} action={run}>
        {confirm}
      </AlertDialogClose>
    </div>
  </AlertDialogContent>
</AlertDialog>
