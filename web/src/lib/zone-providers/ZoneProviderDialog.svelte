<script lang="ts">
  import { Dialog, DialogBackdrop, DialogContent } from "@ui-sdk/svelte/dialog";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore } from "../store.svelte";
  import ZoneProviderForm from "./ZoneProviderForm.svelte";

  const store = getStore();
  const i18n = getI18n();

  const close = () => (store.zoneProviderTarget = null);
</script>

<Dialog
  bind:open={() => store.zoneProviderTarget !== null, (open) => !open && close()}
>
  <DialogBackdrop />
  <DialogContent class="modal" data-size="md">
    {#if store.zoneProviderTarget}
      <ZoneProviderForm
        target={store.zoneProviderTarget}
        onSaved={(id) => {
          close();
          store.toaster.success(i18n.t("zoneProviders.saved", { id }));
        }}
      />
    {/if}
  </DialogContent>
</Dialog>
