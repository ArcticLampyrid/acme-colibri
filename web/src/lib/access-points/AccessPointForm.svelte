<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { DialogClose, DialogDescription, DialogTitle } from "@ui-sdk/svelte/dialog";
  import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/svelte/field";
  import { Input } from "@ui-sdk/svelte/input";
  import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/svelte/select";
  import { untrack } from "svelte";
  import { errorMessage, type KeyReveal } from "../api";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore, type AccessPointTarget } from "../store.svelte";
  import {
    hasIssues,
    ID_PATTERN,
    MAX_MAPPINGS,
    newRow,
    providesFromRows,
    rowsFromProvides,
    validateRows,
    type Issue,
    type MappingRow,
  } from "./mappings";

  interface Props {
    target: AccessPointTarget;
    onSaved: (id: string, reveal: KeyReveal | null) => void;
    busy?: boolean;
  }

  let { target, onSaved, busy = $bindable(false) }: Props = $props();
  const store = getStore();
  const i18n = getI18n();

  const editing = untrack(() => (target.mode === "edit" ? target.accessPoint : null));
  const firstZone = () => store.zoneProviders[0]?.id ?? "";
  let id = $state(editing?.id ?? "");
  let rows = $state.raw<MappingRow[]>(editing ? rowsFromProvides(editing.provides) : [newRow([], firstZone())]);
  let submitted = $state(false);
  let error = $state<string | null>(null);

  const issues = $derived(validateRows(rows, submitted));
  const zoneItems = $derived(store.zoneProviders.map((z) => ({ value: z.id, label: z.id })));
  const message = (issue: Issue) => i18n.t(issue.key, issue.params);

  const update = (key: number, patch: Partial<MappingRow>) => {
    rows = rows.map((row) => (row.key === key ? { ...row, ...patch } : row));
  };
  const remove = (key: number) => {
    rows = rows.filter((row) => row.key !== key);
  };
  const add = () => {
    rows = [...rows, newRow(rows, firstZone())];
  };

  async function save(): Promise<KeyReveal | null> {
    const provides = providesFromRows(rows);
    if (editing) {
      await store.updateAccessPoint(editing.id, provides);
      return null;
    }
    return store.createAccessPoint(id.trim(), provides);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    submitted = true;
    if (hasIssues(validateRows(rows, true))) return;
    busy = true;
    error = null;
    let reveal: KeyReveal | null;
    try {
      reveal = await save();
    } catch (e) {
      error = errorMessage(e);
      return;
    } finally {
      busy = false;
    }
    onSaved(reveal?.accessPoint.id ?? editing?.id ?? id.trim(), reveal);
  }
</script>

<form class="modal-form" onsubmit={submit}>
  <div class="modal-header">
    <DialogTitle class="modal-title">
      {editing ? i18n.t("apForm.editTitle", { id: editing.id }) : i18n.t("apForm.createTitle")}
    </DialogTitle>
    <DialogDescription class="secondary">{i18n.t("apForm.description")}</DialogDescription>
    <DialogClose class="modal-close" data-variant="ghost" data-icon-only disabled={busy} aria-label={i18n.t("common.close")}>
      <Icon name="close" />
    </DialogClose>
  </div>

  <div class="modal-body">
    {#if error}
      <Notification kind="error" title={i18n.t("common.error")}>{error}</Notification>
    {/if}

    <Field name="id">
      <FieldLabel>{i18n.t("apForm.id")}</FieldLabel>
      {#if editing}
        <Input value={editing.id} readOnly />
      {:else}
        <Input bind:value={id} required pattern={ID_PATTERN} maxlength={64} autocomplete="off" spellcheck={false} />
      {/if}
      <FieldDescription>{i18n.t("apForm.idHelp")}</FieldDescription>
      <FieldError match="valueMissing">{i18n.t("apForm.idRequired")}</FieldError>
      <FieldError match="patternMismatch">{i18n.t("common.idInvalid")}</FieldError>
    </Field>

    <fieldset class="mappings">
      <legend class="mappings-legend">{i18n.t("apForm.mappings")}</legend>
      <p class="helper">{i18n.t("apForm.mappingsHelp")}</p>
      {#each rows as row, index (row.key)}
        {const rowIssues = $derived(issues[index])}
        <div class="mapping-row">
          <Field invalid={rowIssues?.suffix ? true : undefined}>
            <FieldLabel>{i18n.t("apForm.suffix", { index: index + 1 })}</FieldLabel>
            <Input
              bind:value={() => row.suffix, (suffix) => update(row.key, { suffix })}
              placeholder="example.com"
              autocomplete="off"
              spellcheck={false}
            />
            {#if rowIssues?.suffix}<FieldError match>{message(rowIssues.suffix)}</FieldError>{/if}
          </Field>
          <Field invalid={rowIssues?.zone ? true : undefined}>
            <FieldLabel>{i18n.t("apForm.zone", { index: index + 1 })}</FieldLabel>
            <Select
              items={zoneItems}
              bind:value={() => row.zoneId || null, (zoneId) => update(row.key, { zoneId: String(zoneId ?? "") })}
            >
              <SelectTrigger class="select-trigger"><SelectValue /><Icon name="chevronDown" /></SelectTrigger>
              <SelectContent>
                {#each zoneItems as item (item.value)}
                  <SelectItem value={item.value}>
                    {item.label}
                    <SelectItemIndicator><Icon name="check" /></SelectItemIndicator>
                  </SelectItem>
                {/each}
              </SelectContent>
            </Select>
            {#if rowIssues?.zone}<FieldError match>{message(rowIssues.zone)}</FieldError>{/if}
          </Field>
          <Button
            class="mapping-remove"
            data-variant="ghost"
            data-icon-only
            aria-label={i18n.t("apForm.removeRow", { index: index + 1 })}
            title={i18n.t("apForm.removeRow", { index: index + 1 })}
            onclick={() => remove(row.key)}
          >
            <Icon name="close" />
          </Button>
        </div>
      {/each}
      <div>
        <Button data-variant="ghost" disabled={rows.length >= MAX_MAPPINGS} onclick={add}>
          <span>{i18n.t("apForm.addRow")}</span><Icon name="add" />
        </Button>
        {#if rows.length >= MAX_MAPPINGS}
          <p class="helper">{i18n.t("apForm.maxRows", { max: MAX_MAPPINGS })}</p>
        {/if}
      </div>
    </fieldset>

    {#if !editing}
      <p class="helper">{i18n.t("apForm.keyNotice")}</p>
    {/if}
  </div>

  <div class="modal-footer">
    <DialogClose data-variant="secondary" disabled={busy}>{i18n.t("common.cancel")}</DialogClose>
    <Button type="submit" data-variant="primary" disabled={busy} focusableWhenDisabled>
      {editing ? i18n.t("common.saveChanges") : i18n.t("common.create")}
    </Button>
  </div>
</form>
