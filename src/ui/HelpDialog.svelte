<script lang="ts">
    import { t } from "@/i18n";

    let { onClose }: { onClose: () => void } = $props();

    let modalEl: HTMLDivElement | undefined = $state();
    $effect(() => {
        modalEl?.focus();
    });

    function onMaskClick(event: MouseEvent): void {
        if (event.target === event.currentTarget) {
            onClose();
        }
    }

    const panelKeys = ["helpPanel1", "helpPanel2", "helpPanel3", "helpPanel4", "helpPanel5"];
    const outKeys = ["helpOut1", "helpOut2", "helpOut3", "helpOut4"];
    const confKeys = ["helpConf1", "helpConf2", "helpConf3", "helpConf4"];
    const v12Keys = ["helpV12_1", "helpV12_2", "helpV12_3", "helpV12_4", "helpV12_5"];
    const v6Keys = ["helpV6_1", "helpV6_2"];
    const v15Keys = ["helpV15_1", "helpV15_2", "helpV15_3", "helpV15_4", "helpV15_5", "helpV15_6"];
    const v02Keys = ["helpV02_1", "helpV02_2"];
    const v03Keys = ["helpV03_1", "helpV03_2"];
    const v04Keys = ["helpV04_1", "helpV04_2", "helpV04_3", "helpV04_4"];
    const v05Keys = ["helpV05_1", "helpV05_2", "helpV05_3", "helpV05_4"];
    const v06Keys = ["helpV06_1", "helpV06_2", "helpV06_3"];
    const v07Keys = ["helpV07_1", "helpV07_2", "helpV07_3", "helpV07_4", "helpV07_5", "helpV07_6", "helpV07_7"];
    const v08Keys = ["helpV08_1", "helpV08_2", "helpV08_3", "helpV08_4", "helpV08_5", "helpV08_6"];
    const v09Keys = ["helpV09_1", "helpV09_2", "helpV09_3", "helpV09_4"];
    const v10Keys = ["helpV10_1", "helpV10_2", "helpV10_3", "helpV10_4"];
    const v11Keys = ["helpV11_1", "helpV11_2", "helpV11_3", "helpV11_4"];
    /** v1.17 §25.8 / AC-460 (0.12.0): sequence diagram section. */
    const v12sKeys = ["helpV12S_1", "helpV12S_2", "helpV12S_3", "helpV12S_4", "helpV12S_5", "helpV12S_6"];
    /** v1.18 §26.6.2 / AC-500 (0.13.0): merge sample + quick sequence linking / layout section. */
    const v13sKeys = ["helpV13S_1", "helpV13S_2", "helpV13S_3", "helpV13S_4", "helpV13S_5"];
    /** v1.19 §27.9 / AC-522 (0.14.0): white-paper canvas fill section. */
    const v14sKeys = ["helpV14S_1", "helpV14S_2"];
    /** v1.20 §28.9 + v1.21 §28.13 E / AC-549 (0.15.0): lifeline extension + marquee + message drag section. */
    const v14lKeys = ["helpV14L_1", "helpV14L_2"];
</script>

<div class="uml-mask" role="presentation" data-testid="uml-overlay" onclick={onMaskClick}>
    <div class="uml-modal uml-modal-wide" role="dialog" aria-modal="true" aria-labelledby="uml-help-title" tabindex="-1" bind:this={modalEl} data-testid="help-dialog">
        <div class="uml-pmhead">
            <h4 id="uml-help-title">{t("helpTitle")}</h4>
            <button class="uml-x-btn" type="button" aria-label={t("closeAria")} onclick={onClose}>✕</button>
        </div>
        <div class="uml-pmbody uml-help-body">
            <p class="uml-help-lead">{t("helpLead")}</p>
            <div class="uml-help-grid">
                <section>
                    <h5>{t("helpH5Panel")}</h5>
                    <ul>
                        {#each panelKeys as key (key)}<li>{t(key)}</li>{/each}
                    </ul>
                </section>
                <section>
                    <h5>{t("helpH5Out")}</h5>
                    <ul>
                        {#each outKeys as key (key)}<li>{t(key)}</li>{/each}
                    </ul>
                </section>
            </div>
            <h5 class="uml-help-sec">{t("helpH5Confirmed")}</h5>
            <ol class="uml-help-list">
                {#each confKeys as key (key)}<li>{t(key)}</li>{/each}
            </ol>
            <h5 class="uml-help-sec">{t("helpH5V12")}</h5>
            <ul class="uml-help-list">
                {#each v12Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V6")}</h5>
            <ol class="uml-help-list">
                {#each v6Keys as key (key)}<li>{t(key)}</li>{/each}
            </ol>
            <h5 class="uml-help-sec">{t("helpH5V15")}</h5>
            <ul class="uml-help-list">
                {#each v15Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V02")}</h5>
            <ul class="uml-help-list">
                {#each v02Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V03")}</h5>
            <ul class="uml-help-list">
                {#each v03Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V04")}</h5>
            <ul class="uml-help-list">
                {#each v04Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V05")}</h5>
            <ul class="uml-help-list">
                {#each v05Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V06")}</h5>
            <ul class="uml-help-list">
                {#each v06Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V07")}</h5>
            <ul class="uml-help-list">
                {#each v07Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V08")}</h5>
            <ul class="uml-help-list">
                {#each v08Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V09")}</h5>
            <ul class="uml-help-list">
                {#each v09Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V10")}</h5>
            <ul class="uml-help-list">
                {#each v10Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <h5 class="uml-help-sec">{t("helpH5V11")}</h5>
            <ul class="uml-help-list">
                {#each v11Keys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <p class="uml-help-foot">{t("helpFoot1")}</p>
            <p class="uml-help-foot">{t("helpFoot2")}</p>
            <p class="uml-help-foot">{t("helpFoot3")}</p>
            <p class="uml-help-foot">{t("helpFoot4")}</p>
            <p class="uml-help-foot">{t("helpFoot5")}</p>
            <p class="uml-help-foot">{t("helpFoot6")}</p>
            <p class="uml-help-foot">{t("helpFoot7")}</p>
            <p class="uml-help-foot">{t("helpFoot8")}</p>
            <p class="uml-help-foot">{t("helpFoot9")}</p>
            <h5 class="uml-help-sec">{t("helpH5V12S")}</h5>
            <ul class="uml-help-list">
                {#each v12sKeys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <p class="uml-help-foot">{t("helpFoot10")}</p>
            <h5 class="uml-help-sec">{t("helpH5V13S")}</h5>
            <ul class="uml-help-list">
                {#each v13sKeys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <p class="uml-help-foot">{t("helpFoot11")}</p>
            <h5 class="uml-help-sec">{t("helpH5V14S")}</h5>
            <ul class="uml-help-list">
                {#each v14sKeys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <p class="uml-help-foot">{t("helpFoot12")}</p>
            <h5 class="uml-help-sec">{t("helpH5V14L")}</h5>
            <ul class="uml-help-list">
                {#each v14lKeys as key (key)}<li>{t(key)}</li>{/each}
            </ul>
            <p class="uml-help-foot">{t("helpFoot13")}</p>
        </div>
        <div class="uml-pmfoot">
            <button class="uml-btn primary" type="button" data-testid="help-ok" onclick={onClose}>{t("helpGotIt")}</button>
        </div>
    </div>
</div>
