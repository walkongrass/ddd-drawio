import { readFileSync } from "node:fs";
import { normalizeModel } from "@/model/ddd/normalize";
import type { Model } from "@/model/ddd/types";

function loadFixture(path: string): Model {
    return normalizeModel(JSON.parse(readFileSync(path, "utf8")));
}

/** Product example model「电商订单系统」(golden input, technical plan v1.5 §6.1). */
export function sampleModel(): Model {
    return loadFixture("tests/fixtures/sample-model.json");
}

/** Special characters + fallback rules model. */
export function specialModel(): Model {
    return loadFixture("tests/fixtures/special-model.json");
}
