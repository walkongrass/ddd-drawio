import { createSampleModel } from "@/model/uml/sample";
import type { Classifier, ClassRelation, Model, PackageNode } from "@/model/uml/types";

export function clone<T>(value: T): T {
    return JSON.parse(JSON.stringify(value)) as T;
}

export function validModel(): Model {
    return clone(createSampleModel());
}

export function pkg(id: string, name: string, parentId: string | null = null): PackageNode {
    return { id, name, parentId };
}

export function cls(
    id: string,
    name: string,
    kind: "class" | "interface" = "class",
    packageId: string | null = null,
    extra: Partial<Classifier> = {}
): Classifier {
    return { id, kind, packageId, name, abstract: false, attributes: [], methods: [], ...extra };
}

export function rel(
    id: string,
    kind: ClassRelation["kind"],
    fromId: string,
    toId: string,
    extra: Partial<ClassRelation> = {}
): ClassRelation {
    return { id, kind, fromId, toId, label: "", fromMultiplicity: "", toMultiplicity: "", ...extra };
}

export function model(partial: Partial<Model> = {}): Model {
    return { name: "测试模型", packages: [], classifiers: [], relations: [], ...partial };
}
