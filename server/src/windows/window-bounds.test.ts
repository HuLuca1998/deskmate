import assert from "node:assert/strict";
import { test } from "node:test";
import { fitBounds, readBounds } from "./window-bounds.ts";

const MIN = { width: 760, height: 520 };
const MAIN = { x: 0, y: 25, width: 1512, height: 920 };
const SIDE = { x: 1512, y: 0, width: 2560, height: 1440 };

test("读存盘：四项都是整数、宽高为正才认；缺项、小数、字符串、数组都当没存过", () => {
  const ok = { x: -40, y: 30, width: 900, height: 600 };
  assert.deepEqual(readBounds(ok), ok);
  assert.equal(readBounds(null), undefined);
  assert.equal(readBounds([1, 2, 3, 4]), undefined);
  assert.equal(readBounds({ x: 0, y: 0, width: 900 }), undefined);
  assert.equal(readBounds({ ...ok, width: 900.5 }), undefined);
  assert.equal(readBounds({ ...ok, height: "600" }), undefined);
  assert.equal(readBounds({ ...ok, width: 0 }), undefined);
});

test("放回屏幕：还在屏内的原样；副屏上的留在副屏", () => {
  const onMain = { x: 100, y: 80, width: 1000, height: 700 };
  assert.deepEqual(fitBounds(onMain, [MAIN, SIDE], MIN), onMain);
  const onSide = { x: 2000, y: 200, width: 1400, height: 900 };
  assert.deepEqual(fitBounds(onSide, [MAIN, SIDE], MIN), onSide);
});

test("放回屏幕：伸出屏外的整个挪进来；比屏大的缩到屏那么大；比下限小的撑到下限", () => {
  assert.deepEqual(
    fitBounds({ x: 1000, y: 600, width: 1000, height: 700 }, [MAIN], MIN),
    { x: 512, y: 245, width: 1000, height: 700 },
  );
  assert.deepEqual(
    fitBounds({ x: 0, y: 25, width: 3000, height: 2000 }, [MAIN], MIN),
    MAIN,
  );
  assert.deepEqual(
    fitBounds({ x: 10, y: 30, width: 300, height: 200 }, [MAIN], MIN),
    { x: 10, y: 30, width: 760, height: 520 },
  );
});

test("放回屏幕：上次那块屏拔了，大小留着放到主屏正中；一块屏都没有回 undefined", () => {
  assert.deepEqual(
    fitBounds({ x: 2000, y: 200, width: 1400, height: 900 }, [MAIN], MIN),
    { x: 56, y: 35, width: 1400, height: 900 },
  );
  assert.equal(fitBounds(MAIN, [], MIN), undefined);
});
