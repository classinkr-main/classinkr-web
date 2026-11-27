import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFile, readdir } from "node:fs/promises"
import { homeScenario, scenarios } from "./scenarios.mjs"

const slugs = new Set()
const versions = new Set()
for (const { slug, title, screen, version, enabled } of scenarios) {
  assert.match(slug, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `잘못된 기능 주소: ${slug}`)
  assert(!slugs.has(slug), `중복 기능 주소: ${slug}`)
  assert.match(screen, /^\/(?!\/)[a-zA-Z0-9/_-]{0,239}$/, `신고에 사용할 화면 경로를 확인하세요: ${slug}`)
  assert.match(version, /^[a-zA-Z0-9_.-]{1,64}$/, `잘못된 테스트 버전: ${slug}`)
  assert(!versions.has(version), `중복 테스트 버전: ${version}`)
  assert(title.trim() && typeof enabled === "boolean", `제목과 공개 여부가 필요합니다: ${slug}`)
  slugs.add(slug)
  versions.add(version)

  const base = new URL(`./tests/${slug}/`, import.meta.url)
  const html = await readFile(new URL("index.html", base), "utf8")
  assert(html.includes(`data-scenario="${slug}"`), `기능의 HTML에서 주소에 맞는 data-scenario가 필요합니다: ${slug}`)
  const module = await readFile(new URL("scenario.js", base), "utf8")
  assert.match(module, /\bexport\s+(?:async\s+)?function\s+mount\s*\(/, `mount(panel)을 내보내야 합니다: ${slug}`)
  const syntax = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: module, encoding: "utf8" })
  assert.equal(syntax.status, 0, `기능 스크립트 문법 오류: ${slug}\n${syntax.stderr}`)
}

const folders = await readdir(new URL("./tests/", import.meta.url), { withFileTypes: true })
assert.deepEqual(folders.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort(), [...slugs].sort(),
  "기능 목록과 실제 테스트 폴더를 맞춰 주세요.")
assert(homeScenario === null || slugs.has(homeScenario), "첫 화면에 지정한 기능을 목록에서 찾을 수 없습니다.")
console.log(`기능 주소와 신고 버전 검증 통과 (${scenarios.length}개)`)
