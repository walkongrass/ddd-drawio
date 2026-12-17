/**
 * Localizes the zh-CN rule messages returned by the model layer
 * (validate.ts / operations.ts) for the English UI. The zh UI shows the
 * messages as-is. Unknown messages fall through unchanged.
 */

import { RELATION_KINDS, type RelationKind } from "@/model/uml/types";
import { RELATION_SHORT_ZH } from "@/model/uml/validate";

const FIXED: Record<string, string> = {
    不能连到自身: "Cannot link to itself",
    "关系的起点和终点不能是同一个节点": "Start and end of a relation cannot be the same node",
    "这两个节点之间没有可用的关系类型": "No relation type is available between these two nodes",
    "起点或终点不存在": "Source or target does not exist",
    "关系不存在": "Relation does not exist",
    "「继承」只能从类指向类": "“Inheritance” can only go from a class to a class",
    "「实现」只能从类指向接口": "“Realization” can only go from a class to an interface",
    "「聚合/组合」只能从类指向类": "“Aggregation/Composition” can only go from a class to a class",
    "关系类型与两端的节点类型不匹配": "Relation type does not match the endpoint kinds",
    "关系类型无效": "Invalid relation type",
    "关联类不存在": "Association class does not exist",
    "关联类不能是该关系的起点或终点": "The association class cannot be an endpoint of this relation",
    "存在无效的关系": "Invalid relation",
    "模型为空：至少添加 1 个类、接口或包": "Empty model: add at least 1 class, interface or package",
    "包名称不能为空": "Package name cannot be empty",
    "类名称不能为空": "Class name cannot be empty",
    "接口名称不能为空": "Interface name cannot be empty",
    "模型名称不能为空": "Model name cannot be empty"
};

export const RELATION_SHORT_EN: Record<RelationKind, string> = {
    INHERITANCE: "Inheritance",
    REALIZATION: "Realization",
    ASSOCIATION: "Association",
    DIRECTED_ASSOCIATION: "Directed association",
    AGGREGATION: "Aggregation",
    COMPOSITION: "Composition",
    DEPENDENCY: "Dependency"
};

const DUPLICATE_RE = /^已存在相同的「(.+?)」关系（(.+?) → (.+?)）$/;
const TOO_LONG_RE = /^(.+?)不能超过 (\d+) 个字符$/;

function shortNameEn(zh: string): string {
    const kind = RELATION_KINDS.find((key) => RELATION_SHORT_ZH[key] === zh);
    return kind ? RELATION_SHORT_EN[kind] : zh;
}

export function localizeReason(reason: string, english: boolean): string {
    if (!english) {
        return reason;
    }
    const fixed = FIXED[reason];
    if (fixed) {
        return fixed;
    }
    const dup = DUPLICATE_RE.exec(reason);
    if (dup) {
        return `A “${shortNameEn(dup[1])}” relation already exists (${dup[2]} → ${dup[3]})`;
    }
    const tooLong = TOO_LONG_RE.exec(reason);
    if (tooLong) {
        const map: Record<string, string> = {
            模型名称: "Model name",
            包名称: "Package name",
            类名称: "Class name",
            接口名称: "Interface name",
            关系标签: "Relation label",
            多重度: "Multiplicity"
        };
        return `${map[tooLong[1]] ?? tooLong[1]} cannot exceed ${tooLong[2]} characters`;
    }
    return reason;
}
