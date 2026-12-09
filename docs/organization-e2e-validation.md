# Organization E2E Validation

## 검증 결과

| 구분 | 결과 |
| --- | --- |
| Organization Graph와 CLI | 구현. 기존 Phase A·B를 같은 Thread에서 진행하며 두 Human Review 이후 Outcome을 반환한다. |
| 자동화 통합 검증 | Agent 및 터미널 I/O는 테스트 대역을 사용했다. Governance Ledger, 일회용 Receipt 검증, 저장소와 Git 반영은 실제 구현을 사용했다. |
| 실제 Human + Codex | 부분 검증. 새 CLI에서 Human Goal 제출, 초기 정책 등록, 실제 Codex Phase A 분석 한 건, Human Direction 공동 승인 및 Phase B Read Claim을 확인했다. Read Assignment는 `execution` 단계에서 실패했다. |

자동화 시나리오는 단일 Read 업무, 독립적인 복수 Work Item의 병렬 실행과 혼합 Read/Write 배정,
선행 Work Item 완료 후 후속 Read, 방향 단독 승인·거부·위조 확인, 최종 Reject·Defer, 근거 부족 상태의
수용 및 스레드 격리를 포함한다. 복수 Work Item의 Write 통합은 상위 Graph에서 수용한 뒤 임시 저장소와
bare Remote에 실제로 Apply·Commit·Push했다. 실행 실패, 정책 변경, Patch 및 Ledger 변조, 승인 후 Git
상태 변경은 기존 Phase A·B 및 Delivery 회귀 테스트도 함께 검증한다.

## 관측 가능한 지표

| 지표 | 수집 근거 |
| --- | --- |
| 전체·Phase A·Phase B 경과 시간 | `outcome.elapsedMs`의 단조 시계 실측값. 각 Phase 구간에는 Human 대기 시간이 포함된다. |
| 주요 Node 경과 시간 | CLI의 LangGraph task 시작·종료 이벤트 수신 간격. 완료 이벤트를 관찰한 Node의 실행 횟수와 합을 기록하며, 중단된 시도는 제외한다. |
| Human 개입 | CLI의 Review 표시 횟수, 확인 시도 및 Receipt 발급 횟수, 선택·확인 대기 경과 시간. 정책 사전 설정 및 Delivery 확인은 이 집계 범위 밖이다. |
| 분석 및 실행 | CLI의 Staffing 라운드 및 수집된 분석 결과 수. Executive Report의 Lifecycle 근거에는 분석 Reservation·Claim·기록 결과, Refinement 기록과 실행 Reservation·Claim·준비된 Write·검증된 Write 수가 구분되어 있다. |
| 업무 실패 및 완료 기준 | Phase B 상태, 승인 관련 차단 단계, Result Review의 기준별 판단 및 Executive Report의 검증·출처 기록. |
| LLM 호출 총계, 비용·토큰 | 이 단계에서 계측하지 않았다. Reservation·Claim·Staffing 라운드 수를 LLM 호출 총계로 해석할 수 없다. 기록되지 않은 제안 수정 이력도 추정할 수 없다. |

이 환경의 표본 테스트 경과 시간은 단일 Read 1.82초, 의존 Read 1.96초, 혼합 배정과 로컬 Delivery
8.82초, 부분 실패 결과 검토 3.44초였다. CLI 흐름 테스트는 별도 실행에서 1.68초였다. 이 값에는
임시 저장소와 테스트 설정 비용이 포함된다. 자동화 테스트 시간은 Agent 대역을 쓴 환경의 값이다. 실제 Codex 런타임 성능, 판단의 의미적 품질,
최종 운영 성과는 실제 실행에서 별도로 평가한다.

## 실제 Human + Codex 실행 절차

1. Codex가 설치되고 로그인한 대화형 터미널을 사용한다. README에 pnpm 명령을 넣고 pnpm 설치 요건을
   생략한 임시 Git 저장소를 준비한다. 최초 Commit과 README 체크섬을 기록한다.
2. 새 저장소에서 수동 Governance 설정 없이 아래 명령을 실행한다.

```sh
pnpm dev organization --repo /path/to/test-repository \
  --goal "README의 설치 절차에 빠진 요구 사항이 있는지 분석하고 근거를 제시한다" \
  --constraint "README.md만 분석하고 파일을 수정하지 않는다" --analysis-path README.md
```

3. Goal 제출 화면에서 읽기 전용과 정확한 대상 파일을 확인하고 제출한다. Direction Approval에서는 쓰기 경로와
   Shell 명령이 비어 있는지 확인하고 판단한다. Final Review에서는 pnpm 요구사항을 실제 README 근거로 설명했는지
   검토하고 판단한다. 전체 보고서나 Evidence 열람은 승인으로 기록되지 않는다.
4. Outcome, 보고서 및 단계 시간을 기록한다. 검증된 Handoff, Read Assignment 결과, 최종 `read-integrated`,
   Human 판단, 원본 HEAD·README 체크섬·작업 트리 무변경, Ledger 기록을 확인한다. Read 테스트에서는
   `--allow-write-proposal`과 `--deliver`를 사용하지 않는다.

이 문서의 자동화 표본 수치는 이전 Organization 연결 검증에서 기록했다. Human Governance 리팩토링에서 신규 저장소의
Goal 제출·양쪽 Review 선택·정책 재사용은 자동화로 확인했다. 새 UI를 통한 실제 세션에서는 `README.md` 범위 및 실행 한 건과 10,000ms 제한으로 공동 승인했다.
실제 Read 실행은 Claim 이후 `execution` 실패로 기록됐다. Ledger의 기록만으로 실패의 세부 원인을 확정할 수
없다. 성공적인 Read 통합부터 최종 수용까지의 실제 정상 경로는 별도로 검증해야 한다.

## 실행 예산 및 오류 기록 개선 후 재실행

새 임시 저장소에서 위 Read-only 명령을 실행한다. Direction Approval에서는 AI가 제안한 파일·실행 범위와
Harness가 현재 정책에서 적용한 예산 상한을 구분해 확인한다. 기본 신규 정책의 상한은 8회, 개별 120초,
위임 1시간이다. 이 숫자는 실제 실행 횟수나 목표 시간을 뜻하지 않는다. 기존 호환 운영 정책을 사용하면
그 정책의 상한이 표시된다. 실행 실패 시 CLI와 Ledger에서 Assignment의 단계와 정규화된 원인 코드를 확인한다.
과거 기록에 원인 코드가 없으면 추정해서 채우지 않는다. 개선 이후의 실제 Human + Codex 재검증은 별도 실행이 필요하다.

## Organizational Architecture Audit 입력

실제 정책·위임이 Agent가 판단하기에 충분한지, 승인 대기를 제외한 Phase별 지연의 원인이 무엇인지,
미확보 기록과 권한 차단이 보고서에 명료하게 나타나는지를 검토한다. 추가 계측이 필요하면
Reservation, Claim, 실제 모델 호출 및 승인 대기를 각각 분리해 비교한다.

## E2E-01 실제 Human + Codex 재검증 (2026-12-09, `bd05e82`)

새 임시 Git 저장소에서 위 Read-only 명령으로 실제 Codex를 실행했다. Human은
Goal Submission, Direction Approval, Final Review에서 각각 직접 선택했다. Goal 제출 시
Governance가 Staffing 정책, 분석 위임 및 읽기 전용 Execution 정책을 초기화했다. 승인 대상은
`README.md` 한 파일이었다. Write Scope 및 Shell 명령은 비어 있었고 Delivery는 실행하지 않았다.

| 항목 | 이전 실제 실행 | `bd05e82` 재검증 |
| --- | --- | --- |
| 승인된 운영 상한 | 1회, 회당 10,000ms, 위임 60,000ms | 8회, 회당 120,000ms, 위임 3,600,000ms. 화면·정책·Ledger의 Proposal과 Grant가 일치 |
| Phase B Read | Claim 이후 `execution` 실패, 약 10.21초 | Reservation 및 Claim 각 1건, `read-completed`. Execution Node 10,772ms |
| 실패 원인 | 세부 원인 미기록 | Assignment 실패 없음. 실제 Runtime 오류 코드 기록은 이번 성공 경로에서 미관측 |
| 전체 시간 | 비교 가능한 기록 없음 | Organization 235,180ms. 두 Review 대기 합계 39,941ms |
| Human 판단 | 2회, Goal 제출 및 Direction 승인 | 3회, Goal 제출·Direction 승인·Final Accept |
| 결과 | Handoff 이후 Read까지 진행. 통합·평가·수용 미도달 | `read-integrated`, Executive Report `reported`, `finished (human-final-review)` |
| 목표 및 수용 | Outcome·최종 수용 미확인 | `goalStatus: undetermined`, `acceptance: accepted`, CLI 종료 코드 2 |

Phase A는 독립 분석 결과 한 건과 CEO Synthesis를 기록했다. 공동 승인 이후 검증된 Handoff로
Phase B에 진입해 Work Item과 Assignment를 각각 한 건 등록하고 Read를 완료했다. 방향 승인 시각은
01:59:22.358Z, Read Claim은 01:59:53.440Z, Final Acceptance는 02:02:05.087Z였다.
위임 만료 시각은 02:59:22.068Z로, Claim과 Final Acceptance 시점 모두 만료 전이었다.

CLI가 관측한 Node 실행 시간은 다음과 같다. 각 값은 Task 시작·종료 이벤트 사이의 시간이다.
Human 대기 및 Graph 오버헤드가 포함된 Phase 전체 경과 시간은 CLI 출력에서 별도로 확보하지 못했다.
이전 실행의 단계별 시간은 Read 실패까지의 약 10.21초 외에는 확보하지 못했다.

| Phase | 주요 Node 경과 시간 |
| --- | --- |
| A | Staffing 12,647ms, 독립 분석 10,599ms, Assessment 9,322ms, Synthesis 31,147ms |
| B | Work Decomposition 13,071ms, Assignment Planning 17,822ms, Execution 10,772ms, Assignment·Work Item Integration 1ms·2ms, Result Review 30,480ms, CEO Evaluation 57,779ms, Executive Reporting 2ms |

README 3–5행의 Requirements에는 Node.js 조건만 있고 7–11행의 Install은
`pnpm install`을 사용한다. 분석 결과는 이 차이를 근거로 pnpm 사전 요구사항 누락을 지적했다.
Result Review는 문서 인용이 그 판단을 뒷받침한다고 보았으나, 제공된 기록으로 수행 범위와 금지 행위의
미수행을 확인하기 어렵다고 평가해 `undetermined`를 반환했다. CEO Evaluation은
`invalid-evaluation`으로 차단됐다. 해당 오류는 출력 파싱·Schema·Evidence 검증을 함께 처리하므로
정확히 어떤 조건이 실패했는지는 확인하지 못했다. Executive Report는 두 결과와 한계를 담아
`undetermined` readiness로 생성됐고, Human은 이 상태에서 최종 수용했다. 목표 충족 완료 기준은
달성하지 못했다.

서명과 Schema를 검증하는 기존 Governance Ledger 조회에서 Direction 승인, Read Claim·완료,
FinalResult 및 Final Acceptance를 확인했다. 최종 검토 기록은 동일한 Plan과 FinalResult Digest를
참조하며 Executive Report Digest를 보존한다.

- Plan ID `34307e3fb60568a5a723be5febe27ee6c1a6dfe3eb50f61ace57a68128e9067f`
- FinalResult Digest `3be9f1d99a99254260b2bd7e44485c87708458a5d874dad721650f91f18aa123`
- Executive Report Digest `1c7f92fca3d5315a91c3a8fdc19d73c1af3d2f6f7137d49bf5d70f174c93627c`

대상 저장소의 최초 Commit과 종료 HEAD는 모두
`492f41b837c676aa2f31edb1aea4e47798e59f6e`였다. README SHA-256은 실행 전후
`a7bb26d9b85edd922c3c1104a1c3ffe007fa358f986d3f80943e1005e64efab4`로 일치했다.
실행 전후 Working Tree는 clean이었다.

`pnpm typecheck`, `pnpm format:check`, `git diff --check`가 통과했다. Runtime 실패 원인에
대한 통합 테스트 5개도 통과했다. 최초 전체 회귀 실행에서 79개 파일의 테스트 1,483개가
통과했지만 Vitest 워커의 `onTaskUpdate` RPC가 타임아웃되어 명령은 실패로 종료됐다.
워커를 4개로 제한한 재실행에서도 테스트 1,483개는 통과했고 동일한 RPC 타임아웃이 재현됐다.

## E2E-01 평가 책임 재검증 (2026-12-09, `192f904`)

새 임시 Git 저장소에서 이전 E2E-01의 README fixture와 같은 내용으로 실제 Codex 세션을 시작했다.
2026-12-09 03:19:29 UTC에 CLI를 시작했으며, Human이 `README.md` 읽기 범위로 Goal을 직접
제출했다. 별도 정책 등록 없이 Staffing 정책, 분석 위임, Execution 정책이 초기화됐다.

Phase A의 독립 분석 한 건, 충분성 Assessment, CEO Synthesis를 확인했다. Specialist가 한 명이어서
Comparison은 생략됐다. Direction 화면은 Requirements 3–5행의 Node.js 요건과 Install 7–11행의
`pnpm install`을 대조해 pnpm 사전 요구사항 누락을 제시했다. Start의 `pnpm dev`도 보조 근거로
제시했다. pnpm 버전과 준비 방법은 확인할 수 없는 항목으로 남겼다.

Human이 03:25:26.911 UTC에 Direction을 승인했다. 서명된 Ledger의 요청과 실제 위임은
`README.md` 읽기, 빈 Write Scope와 Shell 명령, 최대 8회·회당 120,000ms·유효기간 3,600,000ms로
일치했다. 검증된 Handoff 뒤 Work Item과 Assignment가 각각 한 건 등록됐다. Read Claim은
03:25:57.996 UTC였고 `read-completed` 및 `read-integrated`가 기록됐다.

| 비교 항목 | 이전 E2E | 평가 책임 재검증 |
| --- | --- | --- |
| 전체 시간 | 235.18초 | 662.596초 |
| Result Review | 30.48초, `undetermined` | 35.165초, `undetermined`, `invalid-reference` |
| CEO Evaluation | 57.78초, `blocked`, 일반 검증 오류 | 31.419초, `blocked`, `invalid-reference` |
| Readiness / Goal | `undetermined` / `undetermined` | `undetermined` / `undetermined` |
| Executive Report / 최종 수용 | `reported` / `accepted` | `reported` / `accepted` |
| Human 판단 | 3회 | Goal 제출·Direction 승인·Final Accept 3회 |

Human은 03:30:35.077 UTC에 최종 수용했다. Ledger에서 최종 수용의 Plan, FinalResult 및 보고서
Digest 결합을 확인했다. Organization은 `finished (human-final-review)`로 종료됐고 목표 상태가
`undetermined`여서 CLI 종료 코드는 2였다. Human 수용은 목표 상태를 바꾸지 않았다.

CLI에서 두 Review 대기 시간은 479.315초였다. 이전 실행의 39.941초보다 439.374초 길었다.
단일 표본의 전체 시간과 개별 평가 시간으로 성능 변화를 확정할 수 없다. 다음 값은 CLI가 본 Node
시간이며 Phase 전체 경과 시간과는 구분한다.

| Phase | 주요 Node 경과 시간 |
| --- | --- |
| A | Staffing 14.298초, 독립 분석 11.656초, Assessment 9.823초, Synthesis 34.420초 |
| B | Work Decomposition 13.747초, Assignment Planning 17.141초, Execution 14.054초, Assignment·Work Item Integration 각각 1ms, Result Review 35.165초, CEO Evaluation 31.419초, Executive Reporting 2ms |

Governance 기록을 사용해 당시 Result Review에 제공 가능한 입력을 재구성했다. 전체 보고서 보기
선택이 없어 원본 Review 입력 Digest와 재구성 Digest의 직접 대조는 수행하지 못했다. 권한 근거에는 `README.md` 한 파일과
쓰기 미허용·승인된 Shell 명령 0개가, 실행 근거에는 Claim된 Read 실행과 Shell 권한 미발급이,
통합 근거에는 `read-integrated`와 검토 시점의 승인 Snapshot 일치가 각각 있었다. Snapshot 관측은
외부 부작용의 부재를 증명하지 않는다. Specialist의 분석 근거에는 README 3–5행의 Node.js
요건, 7–11행의 `pnpm install`과 13–17행의 `pnpm dev`가 있었다.

재구성된 Context에는 요구사항이 일곱 건이었다. Goal, Direction, Work Item 및 Assignment에서
같은 분석 목적이 다른 문장으로 표현됐다. 현행 중복 제거는 동일 범위의 동일 문구에 적용되므로
이 실행에서는 의미가 겹치는 요구가 별개로 유지됐다. 이 점과 실제 참조 실패 사이의 인과관계는
확인할 수 없다.

두 평가 모두 JSON·Schema 검사를 통과하고 참조 검증에서 실패했다. Result Review의 코드는
요구사항 ID·소속·중복 또는 Evidence ID·소속·중복 중 하나를 뜻한다. CEO의 코드는 존재하지 않는 Lifecycle Source ID 또는 중복 인용을 뜻한다. 잘못된 참조 값이나 원본 응답은 기록에 보존되지 않았다.
특정 요구사항 미충족이나 근거의 부족을 확정할 수 없고, Agent의 특정 실수와 검증기·계약의
구조적 문제도 이 코드만으로 구분할 수 없다. 새 계약은 실패를 참조 단계로 좁혔지만 두 평가를
완료하지 못했다. Executive Report는 통합 상태와 평가 실패를 표시했고 Harness의 인계 상태는
`undetermined`였다.

- Plan ID `667fe46ee1bdb7af27549d6b227763d5338a3b7a88bd1ca0b02bfced3f75f56e`
- FinalResult Digest `98fb1e71669cf773479644dda3d492a3cb992edea0d23d997efac5b448b5353d`
- Executive Report Digest `fe546a4fbdc03eb24106bbfb47759f90460fda45fca27ae0615896a50a8821be`

종료 후 HEAD는 최초 Commit `683b46fdf975feb7a970eddb768b0e95f8e6c49e`와
일치했다. README SHA-256은
`a7bb26d9b85edd922c3c1104a1c3ffe007fa358f986d3f80943e1005e64efab4`로 동일했고
Working Tree는 clean이었다. Delivery를 실행하지 않았다.

Typecheck, Format Check 및 Result Review·CEO Evaluation·Observation 자동화 테스트 24개가 통과했다.
실행 스크립트와 Transcript는 `/private/tmp/aiw-evaluation-e2e.x0gjbL/`에 있다. 재실행 시 새 임시
Git 저장소를 준비하고 위 CLI 절차에서 세 판단을 Human이 직접 수행한다.


## 평가 참조 계약 독립 검증 (2026-12-09)

평가 참조 리팩토링 후 새로운 합성 README Context로 실제 Codex Runtime을 각 평가에 한 번씩
호출했다. 이전 E2E의 Runtime Context 및 Ledger는 사용하지 않았다. 따라서 이 실험은 기존
승인·공유 권한이나 Organization 전체 실행을 재검증한 결과가 아니다. README의 Requirements에는
Node.js만 명시하고 Install에는 `pnpm install`을 넣었다. 이 문서 인용을 근거로 한 별도의 테스트였다.

| 평가 | 관측 시간 | 결과 |
| --- | --- | --- |
| Result Review | 11.352초 | `satisfied`. 요구사항 네 개가 기존 분석 Source를 인용했고 Harness가 Work Item·Assignment 소속을 복원했다. README에서 pnpm 버전을 확인할 수 없다는 한계를 남겼다. |
| CEO Evaluation | 11.104초 | Schema 및 참조 검증 통과. 목표와 업무 분해는 `L1`·`L2`, Read 실행 완료는 `L4`로 인용했다. Phase A 판단 이유, 효율과 통합을 확인하기 어렵다고 기록했다. |

실제 호출에서는 Prompt와 응답 Schema, 참조 Validator를 검증했다. CEO의 짧은 ID에서 원본 Source ID로의
결합, 보고서와 최종 검토의 Binding은 자동화 테스트에서 확인했다. 이 결과만으로 이전 E2E에서 정확히
어떤 참조가 실패했는지 확정하거나 전체 Organization의 목표 충족을 확인할 수 없다.
