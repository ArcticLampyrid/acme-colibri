<script lang="ts">
  import { Button } from "@ui-sdk/svelte/button";
  import { DialogClose, DialogDescription, DialogTitle } from "@ui-sdk/svelte/dialog";
  import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/svelte/field";
  import { Input } from "@ui-sdk/svelte/input";
  import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@ui-sdk/svelte/password-input";
  import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectTrigger, SelectValue } from "@ui-sdk/svelte/select";
  import { Textarea } from "@ui-sdk/svelte/textarea";
  import { untrack } from "svelte";
  import { ApiError, errorMessage, own, validationErrors, type FieldValues } from "../api";
  import { ID_PATTERN } from "../access-points/mappings";
  import Icon from "../components/Icon.svelte";
  import Notification from "../components/Notification.svelte";
  import { getI18n } from "../i18n/index.svelte";
  import { getStore, type ZoneProviderTarget } from "../store.svelte";
  import { createPayload, initialValues, patchPayload } from "./fields";

  interface Props {
    target: ZoneProviderTarget;
    onSaved: (id: string) => void;
  }

  let { target, onSaved }: Props = $props();
  const store = getStore();
  const i18n = getI18n();

  const editing = untrack(() => (target.mode === "edit" ? target.provider : null));
  let id = $state(editing?.id ?? "");
  // Preselect only an unambiguous type, so a provider is never created with a type nobody chose.
  const onlyType = untrack(() => (store.providerTypes.length === 1 ? store.providerTypes[0]!.type : ""));
  let type = $state(editing?.type ?? onlyType);
  const typeDef = $derived(store.providerTypes.find((t) => t.type === type));
  let values = $state.raw<FieldValues>(initialValues(untrack(() => typeDef), editing?.config));
  let errors = $state.raw<FieldValues>({});
  let error = $state<string | null>(null);
  let busy = $state(false);

  const typeItems = $derived(store.providerTypes.map((t) => ({ value: t.type, label: t.label || t.type })));

  const clearError = (name: string) => {
    errors = Object.fromEntries(Object.entries(errors).filter(([key]) => key !== name));
  };
  const setValue = (name: string, value: string) => {
    values = { ...values, [name]: value };
    clearError(name);
  };
  // Field names can repeat across types with a different `secret` flag: never carry a value over.
  const selectType = (next: string) => {
    type = next;
    values = initialValues(store.providerTypes.find((t) => t.type === next));
    errors = {};
    error = null;
  };

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!typeDef) return;
    busy = true;
    error = null;
    try {
      if (editing) await store.updateZoneProvider(editing.id, patchPayload(typeDef, values));
      else await store.createZoneProvider({ id: id.trim(), type, ...createPayload(typeDef, values) });
      onSaved(editing?.id ?? id.trim());
    } catch (e) {
      const shown = new Set(["id", ...typeDef.fields.map((f) => f.name)]);
      const byPath = Object.entries(e instanceof ApiError && e.status === 400 ? validationErrors(e.message) : {});
      const byField = byPath
        .map(([path, text]) => [path.replace(/^(config|secrets)\./, ""), text] as const)
        .filter(([name]) => shown.has(name));
      errors = Object.fromEntries(byField);
      if (byField.length === 0 || byField.length < byPath.length) error = errorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<form class="modal-form" onsubmit={submit}>
  <div class="modal-header">
    <DialogTitle class="modal-title">
      {editing ? i18n.t("zpForm.editTitle", { id: editing.id }) : i18n.t("zpForm.createTitle")}
    </DialogTitle>
    <DialogDescription class="secondary">{i18n.t("zpForm.description")}</DialogDescription>
    <DialogClose class="modal-close" data-variant="ghost" data-icon-only aria-label={i18n.t("common.close")}>
      <Icon name="close" />
    </DialogClose>
  </div>

  <div class="modal-body">
    {#if error}
      <Notification kind="error" title={i18n.t("common.error")}>{error}</Notification>
    {/if}

    {#if editing}
      <Field>
        <FieldLabel>{i18n.t("zpForm.id")}</FieldLabel>
        <Input value={editing.id} readOnly />
      </Field>
      <Field>
        <FieldLabel>{i18n.t("zpForm.type")}</FieldLabel>
        <Input value={typeDef?.label || editing.type} readOnly />
        <FieldDescription>{i18n.t("zpForm.typeLocked")}</FieldDescription>
      </Field>
      {#if !typeDef}
        <Notification kind="warning" title={i18n.t("zoneProviders.unknownType")}>
          {i18n.t("zpForm.typeUnavailable", { type: editing.type })}
        </Notification>
      {/if}
    {:else}
      <Field name="id" invalid={own(errors, "id") ? true : undefined}>
        <FieldLabel>{i18n.t("zpForm.id")}</FieldLabel>
        <Input
          bind:value={id}
          required
          pattern={ID_PATTERN}
          maxlength={64}
          autocomplete="off"
          spellcheck={false}
          onValueChange={() => clearError("id")}
        />
        <FieldDescription>{i18n.t("zpForm.idHelp")}</FieldDescription>
        <FieldError match="valueMissing">{i18n.t("zpForm.idRequired")}</FieldError>
        <FieldError match="patternMismatch">{i18n.t("common.idInvalid")}</FieldError>
        {#if own(errors, "id")}<FieldError match>{own(errors, "id")}</FieldError>{/if}
      </Field>
      <Field>
        <FieldLabel>{i18n.t("zpForm.type")}</FieldLabel>
        <Select items={typeItems} bind:value={() => type, (next) => selectType(String(next ?? ""))} required>
          <SelectTrigger class="select-trigger">
            <SelectValue placeholder={i18n.t("zpForm.typePlaceholder")} /><Icon name="chevronDown" />
          </SelectTrigger>
          <SelectContent>
            {#each typeItems as item (item.value)}
              <SelectItem value={item.value}>
                {item.label}
                <SelectItemIndicator><Icon name="check" /></SelectItemIndicator>
              </SelectItem>
            {/each}
          </SelectContent>
        </Select>
      </Field>
    {/if}

    {#each typeDef?.fields ?? [] as field (field.name)}
      {const label = $derived(field.label || field.name)}
      {const message = $derived(own(errors, field.name))}
      {const required = $derived(!field.optional && !(field.secret && editing))}
      {const bound = { get: () => own(values, field.name) ?? "", set: (next: string) => setValue(field.name, next) }}
      <Field name={`${field.secret ? "secrets" : "config"}.${field.name}`} invalid={message ? true : undefined}>
        <div class="label-row">
          <FieldLabel>{field.optional ? i18n.t("zpForm.optionalLabel", { field: label }) : label}</FieldLabel>
          {#if field.secret && editing}
            {#if own(values, field.name)}
              <span class="tag" data-tone="blue">{i18n.t("zpForm.secretReplace")}</span>
            {:else}
              <span class="tag" data-tone="green">{i18n.t("zpForm.secretConfigured")}</span>
            {/if}
          {/if}
        </div>
        {#if field.multiline}
          <Textarea
            bind:value={bound.get, bound.set}
            rows={6}
            {required}
            placeholder={field.secret && editing ? i18n.t("zpForm.secretKeep") : undefined}
            autocomplete="off"
            spellcheck={false}
            data-agent-hidden={field.secret ? true : undefined}
          />
        {:else if field.secret}
          <PasswordInput bind:value={bound.get, bound.set} {required} autoComplete="new-password">
            <PasswordInputControl placeholder={editing ? i18n.t("zpForm.secretKeep") : undefined} spellcheck={false} />
            <PasswordInputToggle aria-label={i18n.t("common.showSecret", { field: label })}>
              {#snippet children(state)}<Icon name={state.visible ? "viewOff" : "view"} />{/snippet}
            </PasswordInputToggle>
          </PasswordInput>
        {:else}
          <Input bind:value={bound.get, bound.set} {required} autocomplete="off" spellcheck={false} />
        {/if}
        {#if field.hint}<FieldDescription>{field.hint}</FieldDescription>{/if}
        {#if field.secret}
          <FieldDescription>{i18n.t(editing ? "zpForm.secretHelp" : "zpForm.secretCreateHelp")}</FieldDescription>
        {/if}
        <FieldError match="valueMissing">{i18n.t("zpForm.fieldRequired", { field: label })}</FieldError>
        {#if message}<FieldError match>{message}</FieldError>{/if}
      </Field>
    {/each}
  </div>

  <div class="modal-footer">
    <DialogClose data-variant="secondary">{i18n.t("common.cancel")}</DialogClose>
    <Button type="submit" data-variant="primary" disabled={busy || !typeDef} focusableWhenDisabled>
      {editing ? i18n.t("common.saveChanges") : i18n.t("common.create")}
    </Button>
  </div>
</form>
