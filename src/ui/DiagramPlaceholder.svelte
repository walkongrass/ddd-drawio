<script lang="ts">
    import { isEnglish, t } from "@/i18n";
    import { activitySketchSvg, sequenceSketchSvg } from "./sketches";

    let { kind, onBack }: { kind: "activity" | "sequence"; onBack: () => void } = $props();

    const english = isEnglish();
    const title = $derived(t(`futureTitle.${kind}`));
    const sub = $derived(t(`futureSub.${kind}`));
    const enLine = $derived(english ? "" : t(`futureEn.${kind}`));
    const plans = $derived([t(`futurePlan.${kind}.1`), t(`futurePlan.${kind}.2`), t(`futurePlan.${kind}.3`)]);
    const sketch = $derived(kind === "activity" ? activitySketchSvg(t("futureSketchAria.activity")) : sequenceSketchSvg(t("futureSketchAria.sequence")));
</script>

<section id="uml-future-view" class="uml-future-view" aria-live="polite" data-kind={kind}>
    <div class="uml-future-card">
        <span class="uml-future-badge">{t("futureBadge")}</span>
        <h3>{title}</h3>
        <p class="uml-future-sub">{sub}</p>
        {#if enLine}
            <p class="uml-future-en" lang="en">{enLine}</p>
        {/if}
        <div class="uml-future-sketch" aria-hidden="true">{@html sketch}</div>
        <ul class="uml-future-list">
            {#each plans as plan (plan)}
                <li>{plan}</li>
            {/each}
        </ul>
        <div class="uml-future-actions">
            <button class="uml-btn primary" type="button" data-testid="future-back" onclick={onBack}>{t("futureBack")}</button>
            <span class="uml-future-note">{t("futureNote")}</span>
        </div>
    </div>
</section>
