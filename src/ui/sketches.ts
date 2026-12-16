/** Decorative sketches for the reserved Activity / Sequence placeholder pages (ported from Demo v3). */

export function activitySketchSvg(ariaLabel: string): string {
    return (
        `<svg viewBox="0 0 560 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${ariaLabel}">` +
        '<defs><marker id="uml-act-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#475569"/></marker></defs>' +
        '<g fill="none" stroke="#475569" stroke-width="1.5">' +
        '<path d="M 42 100 H 60" marker-end="url(#uml-act-arrow)"/>' +
        '<path d="M 168 100 H 192" marker-end="url(#uml-act-arrow)"/>' +
        '<path d="M 232 76 V 50 H 272" marker-end="url(#uml-act-arrow)"/>' +
        '<path d="M 232 124 V 160 H 272" marker-end="url(#uml-act-arrow)"/>' +
        '<path d="M 388 49 H 412 V 100"/><path d="M 388 169 H 412 V 100"/>' +
        '<path d="M 412 100 H 436" marker-end="url(#uml-act-arrow)"/>' +
        "</g>" +
        '<circle cx="34" cy="100" r="8" fill="#1f2328"/>' +
        '<rect x="64" y="78" width="104" height="44" rx="10" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/>' +
        '<text x="116" y="101" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">提交订单</text>' +
        '<polygon points="232,76 270,100 232,124 194,100" fill="#fff2cc" stroke="#c9b25c" stroke-width="1.5"/>' +
        '<text x="232" y="101" text-anchor="middle" dominant-baseline="central" font-size="10.5" fill="#7c5a12">有库存？</text>' +
        '<text x="240" y="64" font-size="10" fill="#57606a">是</text><text x="240" y="140" font-size="10" fill="#57606a">否</text>' +
        '<rect x="276" y="28" width="112" height="42" rx="10" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/>' +
        '<text x="332" y="50" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">锁定库存</text>' +
        '<rect x="276" y="138" width="112" height="42" rx="10" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/>' +
        '<text x="332" y="160" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">提示缺货</text>' +
        '<rect x="440" y="78" width="96" height="44" rx="10" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/>' +
        '<text x="488" y="101" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">通知用户</text>' +
        '<circle cx="549" cy="100" r="8" fill="#ffffff" stroke="#1f2328" stroke-width="1.6"/><circle cx="549" cy="100" r="4.5" fill="#1f2328"/>' +
        "</svg>"
    );
}

export function sequenceSketchSvg(ariaLabel: string): string {
    return (
        `<svg viewBox="0 0 560 200" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${ariaLabel}">` +
        "<defs>" +
        '<marker id="uml-seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#475569"/></marker>' +
        '<marker id="uml-seq-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10" fill="none" stroke="#475569" stroke-width="1.6"/></marker>' +
        "</defs>" +
        '<g stroke="#94a3b8" stroke-width="1.3" stroke-dasharray="5 4"><line x1="110" y1="46" x2="110" y2="190"/><line x1="280" y1="46" x2="280" y2="190"/><line x1="450" y1="46" x2="450" y2="190"/></g>' +
        '<rect x="58" y="12" width="104" height="34" rx="7" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/><text x="110" y="30" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">订单服务</text>' +
        '<rect x="228" y="12" width="104" height="34" rx="7" fill="#d5e8d4" stroke="#82b366" stroke-width="1.5"/><text x="280" y="30" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">库存服务</text>' +
        '<rect x="398" y="12" width="104" height="34" rx="7" fill="#dae8fc" stroke="#6c8ebf" stroke-width="1.5"/><text x="450" y="30" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="600" fill="#1f2328">支付服务</text>' +
        '<rect x="105" y="58" width="10" height="122" fill="#ffffff" stroke="#6c8ebf" stroke-width="1.4"/>' +
        '<rect x="275" y="74" width="10" height="44" fill="#ffffff" stroke="#82b366" stroke-width="1.4"/>' +
        '<rect x="445" y="128" width="10" height="40" fill="#ffffff" stroke="#6c8ebf" stroke-width="1.4"/>' +
        '<path d="M 116 68 H 271" stroke="#475569" stroke-width="1.5" fill="none" marker-end="url(#uml-seq-arrow)"/><text x="194" y="59" text-anchor="middle" font-size="10.5" fill="#334155">1 检查库存(orderId)</text>' +
        '<path d="M 274 92 H 119" stroke="#475569" stroke-width="1.5" stroke-dasharray="6 4" fill="none" marker-end="url(#uml-seq-open)"/><text x="196" y="83" text-anchor="middle" font-size="10.5" fill="#334155">2 可用数量</text>' +
        '<path d="M 116 122 H 441" stroke="#475569" stroke-width="1.5" fill="none" marker-end="url(#uml-seq-arrow)"/><text x="279" y="113" text-anchor="middle" font-size="10.5" fill="#334155">3 支付(orderId, amount)</text>' +
        '<path d="M 444 148 H 119" stroke="#475569" stroke-width="1.5" stroke-dasharray="6 4" fill="none" marker-end="url(#uml-seq-open)"/><text x="281" y="139" text-anchor="middle" font-size="10.5" fill="#334155">4 支付结果</text>' +
        '<path d="M 116 170 H 158 V 184 H 120" stroke="#475569" stroke-width="1.5" fill="none" marker-end="url(#uml-seq-arrow)"/><text x="166" y="178" font-size="10.5" fill="#334155">5 更新订单状态</text>' +
        "</svg>"
    );
}
