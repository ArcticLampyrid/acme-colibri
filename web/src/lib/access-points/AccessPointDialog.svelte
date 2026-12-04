<script lang="ts">
  import { Dialog, DialogBackdrop, DialogContent } from "@ui-sdk/svelte/dialog";
  import type { KeyReveal } from "../api";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import AccessPointForm from "./AccessPointForm.svelte";

  const store = getStore();
  const i18n = getI18n();
  let pendingReveal: KeyReveal | null = null;
  let busy = $state(false);

  const close = () => (store.accessPointTarget = null);

  // The response holds the only copy of the new key, so nothing may close the dialog while it is pending.
  function saved(id: string, reveal: KeyReveal | null) {
    if (!reveal) {
      close();
      store.toaster.success(i18n.t("accessPoints.saved", { id }));
    } else if (store.accessPointTarget === null) {
      store.revealKey(reveal);
    } else {
      pendingReveal = reveal;
      close();
    }
  }
</script>

<Dialog
  bind:open={() => store.accessPointTarget !== null, (open) => !open && close()}
  dismissible={!busy}
  onOpenChange={(open, details) => {
    if (!open && busy) details.cancel();
  }}
  onOpenChangeComplete={(open) => {
    // Open the key dialog only after this one has returned focus, so the two do not fight over it.
    if (open || !pendingReveal) return;
    store.revealKey(pendingReveal);
    pendingReveal = null;
  }}
>
  <DialogBackdrop />
  <DialogContent class="modal" data-size="md">
    {#if store.accessPointTarget}
      <AccessPointForm target={store.accessPointTarget} onSaved={saved} bind:busy />
    {/if}
  </DialogContent>
</Dialog>
