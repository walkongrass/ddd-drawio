<script lang="ts">
    import { t, tf } from "@/i18n";
    import { LIMITS, type Model } from "@/model/ddd/types";
    import { nameIssue } from "@/ui/formErrors";

    let {
        model,
        update
    }: {
        model: Model;
        update: (mutator: (draft: Model) => void) => void;
    } = $props();

    const nameError = $derived.by(() => {
        const issue = nameIssue(model.name, LIMITS.modelName);
        if (issue === "required") {
            return t("modelNameRequired", "模型名称不能为空");
        }
        if (issue === "tooLong") {
            return tf("modelNameTooLong", { max: LIMITS.modelName });
        }
        return "";
    });

    function setName(value: string): void {
        update((draft) => {
            draft.name = value;
        });
    }

    function setDescription(value: string): void {
        update((draft) => {
            draft.description = value;
        });
    }
</script>

<div class="ddd-form-body" data-testid="form-model">
    <label class="ddd-fld">
        <span class="ddd-flabel">{t("modelName", "模型名称")} <i class="ddd-req" aria-hidden="true">*</i></span>
        <input
            class="ddd-fin"
            data-testid="model-info-name"
            type="text"
            maxlength={LIMITS.modelName}
            placeholder={t("modelNamePlaceholder", "未命名模型")}
            aria-required="true"
            aria-invalid={nameError !== "" ? "true" : undefined}
            value={model.name}
            oninput={(event) => setName(event.currentTarget.value)}
        />
    </label>
    {#if nameError}
        <div class="ddd-ferr" role="alert" data-testid="model-name-error">{nameError}</div>
    {/if}

    <label class="ddd-fld">
        <span class="ddd-flabel">{t("modelDescription", "模型描述")}</span>
        <textarea
            class="ddd-fta"
            data-testid="model-info-description"
            rows="3"
            placeholder={t("modelDescriptionPlaceholder", "可选：一句话说明这个模型的范围……")}
            value={model.description ?? ""}
            oninput={(event) => setDescription(event.currentTarget.value)}
        ></textarea>
    </label>
</div>
