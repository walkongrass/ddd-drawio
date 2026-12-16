<script lang="ts">
    import { t, tf } from "@/i18n";
    import { modelCounts } from "@/model/uml/sample";
    import type { Model } from "@/model/uml/types";

    let {
        model,
        onModelName,
        onLoadSample,
        onClear
    }: {
        model: Model;
        onModelName: (value: string) => void;
        onLoadSample: () => void;
        onClear: () => void;
    } = $props();

    const counts = $derived(modelCounts(model));
</script>

<div class="uml-form-empty">
    <div class="uml-fe-ico" aria-hidden="true">◧</div>
    <p>{t("formHintModelInfo")}</p>
</div>
<div class="uml-fbody">
    <div class="uml-fsec-title">{t("fsecModelInfo")}</div>
    <label class="uml-fld">
        <span class="uml-flabel">{t("modelNameFieldLabel")}</span>
        <input
            class="uml-finput"
            data-bind="model.name"
            value={model.name}
            maxlength="60"
            placeholder={t("modelNamePlaceholder")}
            autocomplete="off"
            oninput={(event) => onModelName(event.currentTarget.value)}
        />
        <div class="uml-ferr" data-testid="model-name-error" hidden={(model.name ?? "").trim() !== ""}>{t("modelNameRequired")}</div>
    </label>
    <div class="uml-fstat" data-testid="model-info-stats">
        {tf("modelInfoStats", {
            pkgs: counts.packages,
            classes: counts.classes,
            interfaces: counts.interfaces,
            relations: counts.relations
        })}
    </div>
    <div class="uml-ffoot">
        <button class="uml-btn sm" type="button" data-act="sample" onclick={onLoadSample}>{t("loadSampleModel")}</button>
        <button class="uml-btn sm danger" type="button" data-act="clear-model" onclick={onClear}>{t("clearModel")}</button>
    </div>
</div>
