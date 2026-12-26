/**
 * Localizes the zh-CN rule messages returned by the model layer
 * (validate.ts / operations.ts) for the English UI. The zh UI shows the
 * messages as-is. Unknown messages fall through unchanged.
 */

import { UNNAMED_PROJECT_LABEL } from "@/model/uml/storage";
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
    "存在重复的关系": "Duplicate relation",
    "模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界，或 1 张带参与者的时序图":
        "Empty model: add at least 1 class, interface or bounded context, or 1 use case, actor or system boundary, or 1 sequence diagram with participants",
    "模型为空：至少添加 1 个类、接口或限界上下文，或 1 个用例、参与者或系统边界":
        "Empty model: add at least 1 class, interface or bounded context, or 1 use case, actor or system boundary",
    "模型为空：至少添加 1 个类、接口或限界上下文": "Empty model: add at least 1 class, interface or bounded context",
    // ---- Sequence diagram (v1.17 §25.9 AC-451) ----
    时序图名称不能为空: "Sequence diagram name cannot be empty",
    // 参与者名称不能为空 is shared with the use case actor (existing mapping above).
    消息文字不能为空: "Message text cannot be empty",
    "消息的发送方 / 接收方不存在": "The message sender or receiver does not exist",
    返回消息不能发给自己: "A reply cannot target itself",
    注释内容不能为空: "Note cannot be empty",
    // ---- Use case diagram (v1.10 §20) ----
    参与者名称不能为空: "Actor name cannot be empty",
    用例名称不能为空: "Use case name cannot be empty",
    系统边界名称不能为空: "System boundary name cannot be empty",
    元素不存在: "Element does not exist",
    未知的关系类型: "Unknown relation type",
    "「关联」只能从参与者指向用例": "“Association” can only go from an actor to a use case",
    "「包含」只能从用例指向用例": "“Include” can only go between use cases",
    "「扩展」只能从用例指向用例": "“Extend” can only go between use cases",
    "「泛化」只能从参与者指向参与者，或从用例指向用例":
        "“Generalization” can only go from an actor to an actor or from a use case to a use case",
    "这两个元素之间没有可用的关系类型": "No relation type is available between these two elements",
    "关系的起点和终点不能是同一个元素": "Start and end of a relation cannot be the same element",
    "限界上下文名称不能为空": "Bounded context name cannot be empty",
    "类名称不能为空": "Class name cannot be empty",
    "接口名称不能为空": "Interface name cannot be empty",
    "工程名称不能为空": "Project name cannot be empty",
    "备注内容不能为空": "Note cannot be empty",
    "备注挂靠的对象不存在": "The note's target no longer exists",
    "备注数量不能超过 100 条": "At most 100 notes are allowed",
    "折点坐标无效": "Invalid route point coordinates",
    "折点不能超过 32 个": "At most 32 route points are allowed"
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

const USE_CASE_RELATION_SHORT_EN: Record<string, string> = {
    包含: "Include",
    扩展: "Extend",
    泛化: "Generalization"
};

function shortNameEn(zh: string): string {
    const kind = RELATION_KINDS.find((key) => RELATION_SHORT_ZH[key] === zh);
    if (kind) {
        return RELATION_SHORT_EN[kind];
    }
    return USE_CASE_RELATION_SHORT_EN[zh] ?? zh;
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
            工程名称: "Project name",
            限界上下文名称: "Bounded context name",
            类名称: "Class name",
            接口名称: "Interface name",
            关系标签: "Relation label",
            多重度: "Multiplicity",
            备注: "Note"
        };
        return `${map[tooLong[1]] ?? tooLong[1]} cannot exceed ${tooLong[2]} characters`;
    }
    return reason;
}

// ---- Storage notices / warnings (zh-CN strings from storage.ts → English UI) ----

const NOTICE_REASONS: Record<string, string> = {
    "model.json 内容不是有效的 JSON": "model.json is not valid JSON",
    "model.json 格式无法识别": "model.json format not recognised",
    "model.json 缺少模型数据": "model.json is missing model data",
    "工程文件内容不是有效的 JSON": "Project file is not valid JSON",
    "工程文件内容为空": "Project file is empty",
    "工程文件格式无法识别": "Project file format not recognised",
    "工程文件缺少模型数据": "Project file is missing model data",
    "工程文件版本无法识别": "Project file version not recognised"
};

const MIGRATED_RE = /^已将原有模型迁移为工程「(.*)」$/;
const DDD_BACKUP_FAILED_RE = /^旧版 DDD 模型备份失败（(.*)），已以空模型启动$/;
const RESET_MODEL_SUFFIX = "，已重置为空模型";
const RESET_PROJECT_SUFFIX = "，已重置为空工程";

function localizeNoticePart(text: string): string {
    if (text === "旧版 DDD 模型已备份到 model.v1.backup.json，当前为空模型") {
        return "Legacy DDD model backed up to model.v1.backup.json; starting with an empty model";
    }
    if (text === "工程索引已从备份恢复") {
        return "Project index restored from backup";
    }
    if (text === "工程文件缺失，已重置为空工程") {
        return "Project file is missing; reset to an empty project";
    }
    const migrated = MIGRATED_RE.exec(text);
    if (migrated) {
        const name = migrated[1] === UNNAMED_PROJECT_LABEL ? "Untitled project" : migrated[1];
        return `Existing model migrated to project "${name}"`;
    }
    const failed = DDD_BACKUP_FAILED_RE.exec(text);
    if (failed) {
        return `Legacy DDD model backup failed (${failed[1]}); started with an empty model`;
    }
    if (text.endsWith(RESET_MODEL_SUFFIX)) {
        const mapped = NOTICE_REASONS[text.slice(0, -RESET_MODEL_SUFFIX.length)];
        return mapped ? `${mapped}; reset to an empty model` : text;
    }
    if (text.endsWith(RESET_PROJECT_SUFFIX)) {
        const mapped = NOTICE_REASONS[text.slice(0, -RESET_PROJECT_SUFFIX.length)];
        return mapped ? `${mapped}; reset to an empty project` : text;
    }
    return text;
}

/**
 * Localizes storage load notices / warnings (zh-CN strings from storage.ts) for
 * the English UI: migration notice, index restored from backup, missing / corrupt
 * project file, legacy DDD backup notice / warnings. Warnings combined with "；"
 * are mapped part by part. Chinese UI and unknown messages pass through unchanged.
 */
export function localizeNotice(text: string, english: boolean): string {
    if (!english || text === "") {
        return text;
    }
    return text.split("；").map(localizeNoticePart).join("; ");
}
