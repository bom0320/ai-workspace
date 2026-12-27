# Development Organization Workflow Architecture

이 문서는 Development Organization의 실행 계약, Phase 간 Handoff, Graph State / Output 소유권과
Graph 계층을 설명한다. Stage / Node / Application의 설계 판단 기준은
[Workflow Responsibility Boundaries](workflow-responsibility-boundaries.md)에 둔다. Step 2.5에서는 Organization을 최상위 Graph, Phase A / Phase B를 주요
Subgraph로 두는 실행 계층을 결정했다. 현재 구현은 Phase A의 Staffing / Approval, Specialist Decisions / Comparison, CEO Synthesis와 선택적 Human Direction Governance까지 통합했으며
Phase B Graph는 CEO Work Decomposition부터 Human Final Review까지 진행한다. Organization Graph는 검증된 공동 승인 Handoff를 통해 Phase를 연결한다.

문서별 기준은 다음과 같다.

| 문서 | 소유하는 질문 |
| --- | --- |
| [Project Direction](project-direction.md) | 왜 만들며 어떤 Governance / Build vs Adopt 원칙을 지키는가? |
| [Architecture](architecture.md) | 현재 시스템과 Application / Infrastructure의 책임·신뢰 경계는 무엇인가? |
| 이 문서 | Organization을 어떻게 실행하고 Phase 전환·State·Output을 어떻게 전달하는가? |
| [Workflow Responsibility Boundaries](workflow-responsibility-boundaries.md) | Stage·Node·Application을 언제, 어떤 근거로 나누며 정책·신뢰 검증을 어디에 두는가? |
| [Roadmap](roadmap.md) | 무엇을 구현했고 무엇을 다음에 검증하는가? |
| [CLI & Human Interface](cli-and-human-interface.md) | 현재 사람이 어떻게 입력·확인·실행하는가? |

**구현 사실**, **목표 실행 계약**, **권장 검토 방향 / 미결정**을 구별한다. 목표 계약은 기존 설계 판단의
의미적 기준이며 새로운 TypeScript 타입, Zod Schema, Graph 또는 저장 형식을 선언하지 않는다.

## 1. Architecture Context

다음은 전체 목표이며 현재 연결된 E2E가 아니다.

```text
Human Goal / Constraints
          ↓
Development Organization
          ↓
Phase A — Decision & Approval
          ↓
Approved Decision
          ↓
Phase B — Detailed Design & Execution
          ↓
Executive Report → Human
```

CEO는 문제 해석·판단·제안·업무 배치와 진행 평가를 수행한다. Application은 Staffing, Decision,
Comparison, Planning, Execution 등의 기능을 제공하며 Harness Governance는 승인·권한·Scope·Budget·
Context·Evidence·Verification의 규칙과 허용 조건을 소유한다. Human은 최종 승인 권한을 가진다.

LangGraph는 이 기능을 연결하는 실행 순서·조건부 분기·실행 상태를 담당하며, 향후 중단·재개·복구의
실행 메커니즘을 맡는다. Step 7.2는 Human Direction Review에 한정한 메모리 Checkpoint / Interrupt / Resume를 연결했다. 프로세스 재시작 복구는 지원하지 않는다.
기존 Codex는 Agent Execution Runtime으로 유지한다.

CLI는 Governance 관리의 사용자 입력, Human Confirmation 및 결과 출력 계층이다. 이 실행 범위는
전체 Workflow의 Graph 계층이나 Subgraph 필요성을 결정하는 유일한 근거로 삼지 않는다.

## 2. Organization Workflow Execution Contract

최상위 `createDevelopmentOrganizationGraph()`는 Goal과 Repository의 일치를 확인한 뒤 Phase A를 실행한다.
완료된 공동 승인 Handoff를 Governance에서 검증한 뒤에만 Phase B를 실행한다.

| 단계 | Organization의 실행 책임 | Application / Governance 경계 |
| --- | --- | --- |
| Human 입력 | 원본 Goal / Constraints와 대상 Repository를 전달 | 기존 Domain 계약을 재사용하고 Agent가 제약을 임의 변경하지 않음 |
| Phase A | 판단·승인 Workflow 실행과 결과 확인 | Staffing, 판단 근거 검증, 해결 방향 승인 의미는 해당 Application / Governance가 소유 |
| Phase B 진입 | Phase A 완료의 `ApprovedDecision`과 `ExecutionDelegation`을 Ledger에서 검증한 뒤 업무 분해로 전달 | Governance는 승인 기록의 무결성을 검증하고 Planning / Execution은 실제 사용 시점의 적격성을 검증 |
| Phase B | 상세 업무 실행·검증·진행 평가 결과를 수집 | 개별 업무의 승인·권한·Scope·Budget·Verification을 별도로 충족 |
| 전체 종료 | 결과·미완료 사유·Human 판단 필요 여부를 구분해 반환 | 업무 완료 및 보고의 근거를 보존하고 실패를 성공으로 바꾸지 않음 |

Organization은 Domain 검증을 Graph의 조건문으로 다시 구현하지 않는다. Graph는 검증 API의 결과에
따라 이동한다. Phase A와 Phase B는 각자의 Graph를 유지하고, 상위 Graph에 포함되면 부모의
MemorySaver를 상속한다. 두 Human Review는 동일 `thread_id`의 네임스페이스가 구분된 체크포인트에서
Interrupt·Resume된다. 컨트롤링 터미널의 한 번의 선택으로 Action 및 일회용 Receipt를 만든다. Resume 값은 Action만 전달한다.
CLI 확인 콜백은 해당 Binding에 대응하는 Receipt를 인메모리에서 한 번 전달하며, 각 Phase의 Governance에서
현재 기록과 승인 범위를 재검증한다. 체크포인트는 프로세스 내부에 유지된다.

반환 State의 `phaseA`와 `phaseB`는 각 Phase의 `phaseOutcome`이다. 기존 업무 Node가 다음 단계를 선택할 때
종료 분기라면 종료한 단계를 명시하여 해당 Phase의 마지막 Node로 요약을 전달한다. 성공한 공동 승인 Handoff만
다음 Phase의 입력으로 넘긴다. 상위 Graph는 Phase 내부 필드를 탐색하지 않고 이 요약을 취합한다.

상위 State에는 원본 Goal, 검증된 `handoff`와 Phase 요약, `outcome`이 남는다. `phaseB` 요약에는
`finalResult`, `executiveReport`, `finalReviewResult` 및 `finalReviewInput`이 보존된다. 개별 Assignment·분석·검증
상세는 하위 체크포인트 또는 Governance 기록에서 조회한다. 같은 Graph 인스턴스에서 실행 중인 하위 Task의 체크포인트는 `getState(config, { subgraphs: true })`로 확인한다.
종료 후에도 같은 `thread_id`에서 확보한 `checkpoint_ns`를 지정하면 해당 Phase의 세부 State를 조회할 수 있다. `outcome`은 종료 단계·상태·원인, Phase B 진입 여부, 목표 상태, 수용 여부,
전체 및 Phase별 경과 시간을 제공한다. 부분 결과를 Human이 수용했더라도 해당 Goal의 달성 여부는 독립적으로 유지된다.

CLI 정상 경로는 **Goal Submission → Direction Approval → Human Final Review**의 세 판단 시점을 사용한다.
초기화는 상위 Graph 진입 전에 Goal 제출의 Receipt로 수행한다. 직접 Phase API를 실행하는 호출자는 기존 방식대로
유효한 정책·위임과 신뢰된 확인 콜백을 준비한다. Revision과 선택적 Delivery에 따른 추가 상호작용은 정상 경로와 구분한다.

### 종료 의미와 후속 실행

아래는 의미 구분이며 새로운 상태 enum이나 공통 Result Schema가 아니다.

| 결과 의미 | 후속 실행 조건 |
| --- | --- |
| Graph 실행 종료 | 해당 실행 경로가 멈췄다는 사실만 나타냄. 성공·업무 완료·승인을 추론하지 않음 |
| 단계 완료 | 해당 단계의 목적을 달성했다는 뜻. Staffing Scope 발급은 전체 Phase A 완료가 아님 |
| 전체 업무 완료 | 승인된 업무의 실행·검증·Review / Delivery 결과와 최종 보고를 근거로 판단해야 함. 구체적인 완료 계약은 미정 |
| Human 승인 대기 | 해당 승인이 필요한 후속 실행을 시작하지 않음. 현재 콜백 부재의 승인 대기는 durable pause가 아님 |
| Human 거부 | 거부된 대상에 근거한 후속 실행을 시작하지 않음. 거부를 자동 재시도로 바꾸지 않음 |
| CEO Escalation | 질문·불확실성·판단 필요 사항을 보존하고 필요한 Human 판단 이전에 임의 진행하지 않음 |
| 검증 또는 실행 실패 | 실패 단계·원인을 보존하고 해당 결과를 성공으로 취급하지 않음. 재시도·복구 허용 정책은 별도 검토 |
| 명시적 생략 | 실행하지 않은 이유와 후속 진행 가능 여부를 구분. 현재 Stage 4의 단일 비교는 skipped / insufficient-decisions이며 실행 성공과는 다름. 다른 생략 계약은 후속 검토 |

Phase A 승인 대기·거부·Escalation·실패는 Phase B 진입 조건을 충족하지 않는다.
Phase B의 CEO Lifecycle Evaluation은 조직 운영을 평가하고 Harness는 검증된 완료 조건으로 인계 준비 상태를 산출한다. 최종 수용 판단은 Human Final Review에서 기록하며, 변경 반영 권한은 Governed Delivery에서 별도로 다룬다.

## 3. Phase별 책임

Stage별 업무 목적·입력·성공 결과·후속 진행 조건은
[Stage 책임 경계](workflow-responsibility-boundaries.md#2-첫-번째-경계--stage)를 따른다.
이 절은 Phase별 목표 순서와 현재 실제 연결 범위를 설명한다.

### 현재 Workflow Feature와 Application의 대응

Workflow Feature는 각 Phase의 업무 진행 단계에 따라 배치한다. 아래 Application 경로는 각 Feature가 주로 호출하는 업무 기능을 가리킨다.

| Phase | Workflow `features/` | 주요 `application/` 경로 |
| --- | --- | --- |
| A | `analysis-assignment/` | `management/allocation/analysis-assignment/` |
| A | `specialist-analysis/` | `specialist/analysis/` |
| A | `decision-support/comparison/` | `management/decision-support/comparison/` |
| A | `decision-support/analysis-review/` | `management/decision-support/analysis-review/` |
| A | `decision-support/synthesis/` | `management/decision-support/synthesis/` |
| A | `governance/` | `governance/` |
| B | `work-decomposition/` | `management/work-decomposition/` |
| B | `assignment-planning/` | `management/allocation/execution-assignment/` |
| B | `execution/` | `specialist/execution/` |
| B | `integration/` | `integration/assignment/`, `integration/work-item/` |

`nodes/`는 Graph Node와 Node Factory를 소유한다. Phase A의 승인된 Specialist 호출 연결과 요청 검증은 각각 `specialist-analysis/execution/`과 `specialist-analysis/validation/`에 두고, Refinement 상태 변환은 `decision-support/analysis-review/refinement-state.ts`에 둔다. Phase B의 Work Item 선택은 `work-decomposition/nodes/`에 두고, 복수 Assignment 실행은 `execution/coordination/`에서 조정한다.

### Phase A — Decision & Approval

해결 방향을 판단하고 Human 승인을 받는 것이 목적이다. 목표 순서는 다음과 같다.

```text
Human Goal / Constraints
→ Load System Policy and delegated assignment constraints
→ CEO Intent / Staffing / Context / Budget Proposal
→ Harness Staffing Authorization → Scope issuance when delegated
→ Specialist Authorization / Reservation / Claim
→ Independent Decisions (v2)
→ Decision Comparison (v3)
→ CEO Analysis Assessment (sufficient / refinement-required / blocked)
  → 필요 시 승인 범위 검증 · 증분 Staffing · 선택적 Specialist 분석 → Comparison
→ CEO Synthesis: Recommendation / Rationale / Evidence / Trade-off / Unresolved Issues
→ Harness Validation
→ Human Direction Governance: Approve / Request Revision / Reject
→ Approved Decision
```

여섯 업무 Stage의 계약과 Result 분리의 판단 이력은
[Phase A Stage 사례](workflow-responsibility-boundaries.md#phase-a의-여섯-업무-목적과-진행-조건)에 모은다.
현재 단일 Decision 경로는 Comparison Application을 호출하지 않는다.
Stage 3 완료 후 Stage 4가 skipped / insufficient-decisions를 명시한다.

Staffing Approval은 분석 조직·Context·호출 예산에 대한 승인이다. Direction Governance는 종합된
해결 방향에 대한 승인이다. 두 승인은 서로 다르며 Staffing Scope만으로 해결 방향이 승인됐다고 보지 않는다.
Override도 변경 대상의 검증과 필요한 승인을 충족해야 하며, CEO의 제안은 승인이나 권한이 아니다.

**현재:** Phase A는 하나의 실행 경로를 사용한다.

```text
System Policy + HumanDelegation → Staffing → 위임 승인 → Specialist Preflight
→ Authorization / Claim / Analysis 반복 → Comparison
→ Assessment / 필요한 경우 위임 범위 내 Refinement와 추가 분석
→ CEO Synthesis → Human Direction Review → 최종 승인 결과
```

`createPhaseAGraph()`는 기본적으로 방향과 실행 위임의 동시 승인까지 진행한다. 방향 단독 승인이 필요한 경우
`directionApproval: "direction-only"`를 선택한다. 이 방식은 같은 분석·승인 경계를 거치며 완료된 Phase B Handoff를 발급하지 않는다.
Phase A의 Staffing 및 Analysis Refinement에는 현재 유효한 HumanDelegation이 필요하다.
현재 위임을 초과한 제안은 기존 Revision 경로에서 수정하며, 위임 내 대안이 없으면 중단한다.
Human은 최종 해결 방향과 실행 위임을 확인한다. 방향 검토는 동일한 Graph 인스턴스와
`configurable.thread_id`에서 Interrupt / Resume를 사용한다. Resume action의 Review ID·Binding과 실제 Human Receipt를 검증한다.

#### Phase A 자율 분석 승인

System Policy는 CEO의 Repository 조사 상한을 정하고, HumanDelegation은 Specialist 배정의 자동 승인 상한을 정한다.
기본 Graph는 먼저 현재 위임을 확인한다. System Policy를 통과한 Staffing Draft가 위임만 벗어나면
기존 `runStaffingLoop()`에서 Staffing Revision을 수행한다. CEO는 `previousDraft`와 `revisionReason`을
받고, 수정된 Draft는 기존 호출 수, Snapshot, Context 및 시간 상한 안에서 다시 검증된다.
최종 Scope 발급과 이후 실행은 최신 Governance 기록에서 권한을 다시 확인한다.

Refinement는 기존 Scope와 잔여 예산을 우선 재사용한다. 새 Scope가 필요하면 위임 범위에서 발급하고,
Refinement Proposal이 위임 범위를 벗어나면 기존 Assessment를 통해 제안의 Revision을 한 번 요청한다.
수정된 제안도 허용되지 않거나 분석이 여전히
불충분하면 중단한다. 최초 Scope의 누적 분석 예산과 Refinement 횟수 한도를 유지한다.
정상 자율 실행에서 직접 Human 승인은 최종 방향 및 실행 위임 공동 승인에 남는다.

Revision은 아직 승인되지 않은 제안이나 계획의 수정이다. Staffing Revision은 배정안을,
Synthesis Revision은 검토 중인 해결 방향을 수정한다. Analysis Refinement는 기존 분석을 보완하며,
필요한 추가 분석을 제안하는 과정에서 제안의 Revision이 발생할 수 있다. Execution Rework는 이미
수행된 업무의 문제를 해결하고, Retry는 일시적 실패 이후 같은 작업을 다시 시도한다.

### Phase B — Detailed Design & Execution

**현재 Workflow.** 호출자가 Phase A의 검증 가능한 승인·위임 쌍을 Phase B에 전달한다.
아래 화살표는 전체 옵션을 활성화하고 각 진입 조건을 충족한 경로다.
[Phase B Graph](../src/workflows/development-organization/phase-b/graph.ts)

```text
PhaseBHandoff
  → run-work-decomposition (Handoff 검증 후 Work Item 제안)
  → plan-assignments (AssignmentPlan 등록)
  → execute-assignment-plan
  → integrate-assignments
  → integrate-work-items
  → run-result-review (옵션)
  → run-ceo-evaluation (옵션)
  → build-executive-report (옵션)
  → prepare-final-review → human-final-review → finalize-final-review (옵션) → END
```

기본 Graph는 Work Decomposition까지 실행한다. 분해 제안이 성공하고 배정 계획이 활성화되면
제안의 모든 Work Item으로 Plan을 만든다. 실행 옵션과 `prepared` Plan이 있어야 실행한다. Assignment Integration은 활성화되어 있고 실행 완료된 Work Item이 하나 이상일
때 진행한다. 최종 통합이 활성화된 경우 실행 완료 업무가 없어도 `integrate-work-items`에서 누락·실패를
반환할 수 있다. 앞 단계의 진입 조건이 충족되지 않으면 해당 지점에서 결과를 보존하고 종료한다. Handoff 검증은 첫 Node 내부에서 이루어진다.
Dependency Resolution, 선행 결과 공유, ExecutionBase는 [Execution 내부 기능](#phase-b-execution-내부-구조)이다.

**목표 흐름과 설계 이력.** 초기 설계의 Planning Coordination은 선행 산출물이 필요한 계획을 늦추기
위한 구상이었다. 현재 배정 계획을 먼저 등록하고 Write Assignment 내부에서 선행 실행 결과를 확인한 뒤
상세 계획을 수립한다. 아래는 실행과 통합 이후의 목표이며 [로드맵](roadmap.md#phase-b-개발-로드맵)이
구현 범위를 구분한다.

```text
Execution / Integration → Result Review → CEO Lifecycle Evaluation
  → Executive Report → Human Final Review → END
```

#### Phase B Result Review

`resultReview: true` 또는 `resultReview: { sharePaths, agent }`로 활성화한다. Assignment Execution이
필요하다. 설정된 통합 단계가 종료되면 `run-result-review`가 한 번 호출되며, 통합이 생략되거나 실패하고
일부 Assignment가 대기 중이어도 검토할 수 있다. 기본 Graph 종료 조건은 옵션이 꺼진 경우 그대로 적용된다.

```text
실행 결과 + 통합 결과 → run-result-review → runResultReview()
  → Governance에서 등록 Plan·실행 및 통합 근거 복원
  → 공유 가능한 Context → 읽기 전용 Result Review Agent
  → 스키마·요구사항·Evidence Reference 검증 → resultReview
```

Application은 Handoff, Plan ID, 선택적 실행 실패·거부 상태와 통합 결과, 명시적 공유 파일 목록을
받는다. Governance는 등록 Plan과 승인 방향, Ledger의 실행·통합 기록을 대조한다. 실행에 이르지 못한
Graph 상태는 참고 상태로만 남긴다. Work Item 기록에서 원본 분석과 준비 TaskContract, 실행 및 Patch
출처를 복원한다. 성공한 FinalResult는 기존 승인·위임·Plan·Snapshot, 의존 순서의 Work Item 기록 및
Artifact에 결합해 Ledger에 저장한다. 실제 Patch 경로를 보고서의 변경 경로와 대조한다. Review는
이 기록에서 최종 Patch와 Verification을 복원한다. 예전 Ledger에는 FinalResult 기록이 없어도 읽을
수 있으며, 당시 결과를 새 기록으로 소급 등록하지 않는다.

`shareScopes`는 CEO가 제안하고 Human이 Direction Approval에서 Execution Delegation과 함께 승인한
검토 공유 범위다. 정책 및 위임의 읽기 범위에 포함되어야 하며, 파일 또는 디렉터리로 표현한다.
검토는 검증된 실행 기록의 파일만 공유한다. 검증된 신규 파일도 승인된 공유 디렉터리 안에 있으면
Patch 근거로 사용할 수 있다. 명시적인 `sharePaths`는 정확한 파일 단위의 추가 제한으로 적용한다.
기존 위임에서 `shareScopes`가 생략된 경우에는 기존 명시적 파일 목록만 사용한다.
Result Review와 Evaluation은 현재 정책·유효 위임 및 같은 공유 범위 Digest를 확인한다. 기록 조회는
현재 Snapshot이나 활성 위임을 요구하지 않는다. 만료 또는 철회된 경우 Agent 공유를 중단한다.
분석·계획 자유 텍스트는 원본 읽기 범위 전체가 공유 가능한 경우만 제공한다. Worker 출력, 전체 Ledger,
Artifact 절대 경로는 전달하지 않는다. Context는 128 KiB, 개별 Patch는 64 KiB, Agent는 120초로 제한한다.

검토 기준은 Goal과 Constraints, 승인 방향, 업무·배정의 목표와 Deliverable 및 공유 가능한 기존
Acceptance Criteria다. 동일 범위에서 문구가 일치하는 목표와 산출물은 한 번 검토한다. 서로 다른
업무 범위, 자유 형식 제약, TaskContract 기준은 각각 보존한다. 원본 계획에는 모든 목적과 산출물이 남는다.

Governance는 승인된 범위, 발급된 접근 수준과 Shell 제한, Claim 및 실행 상태를 구조화해 제공한다.
읽기 전용 통합에서 승인된 HEAD와 작업 트리를 대조한 시점의 관측을 함께 제공한다. 승인 범위와
실행 후 관측은 각각 그 사실이 확인된 범위까지만 근거로 사용한다. 문서 분석과 실제 변경은 산출물의
의미적 충족을 뒷받침한다. 검증된 권한·실행·통합 기록은 해당 사실과 직접 연결되는 제약의 근거가
될 수 있다. 자유 형식 제약은 자동 분류하지 않으며, 입증되지 않은 부분은 `undetermined`로 남긴다.

결과는 `satisfied`, `unsatisfied`, `undetermined` 중 하나이며 Plan·입력 Digest 및 근거 식별자에 연결된다.
출처 검증에 실패하거나 공유 가능한 실질 근거가 없으면 Agent 호출을 차단한다. 미완료 실행이나
필수 통합 근거 누락은 전체 충족을 차단한다. `observations`에는 Ledger 사실과 Workflow 보고를
구분하여 실패·대기·패치 충돌·누락 업무를 보존한다. 상태나 보고된 실패 단계가 다르면 Ledger
기록을 우선한다. Agent Finding은 요구사항 ID와 근거 ID를 인용한다. Harness는 확인된 요구사항에서
Work Item·Assignment 소속을 채우며, 보고와 인계 시 기록된 소속과 근거 범위를 다시 대조한다.
Agent용 Context는 각 요구사항에 기존 범위 규칙으로 계산한 `eligibleSourceIds`를 제공한다.
Evidence 본문은 공통 목록에 한 번 제공하며, 목록의 포함 여부는 인용 범위만 나타낸다.
Goal과 Constraint 같은 전역 요구사항에는 전체 공유 목록이 허용된다. Work Item 요구사항은 동일
Work Item의 통합 및 소속 Assignment 근거를, Assignment 요구사항은 동일 Assignment 근거만
인용할 수 있다. 참조 허용 목록과 사후 Validator는 같은 범위 규칙을 사용한다. 검증된 원본 Context의
Binding을 유지하며, 전송용 목록에 기존 Context 크기 한도를 적용한다.
참조 오류에는 실패 유형과 Finding·Evidence의 배열 위치를 포함한다. 근거가 부족한 경우와 잘못된 참조를
구분하며, 모델이 반환한 미검증 참조 값이나 원문 응답은 보존하지 않는다.

#### Phase B CEO Evaluation

`ceoEvaluation: true` 또는 `ceoEvaluation: { agent }`는 `resultReview` 설정을 요구한다.
Review 다음 Node에서 한 번 호출하고 결과를 `ceoEvaluation` State에 남긴다.

```text
run-result-review → run-ceo-evaluation
  → Plan·FinalResult·Review 참조 및 현재 공유 권한 검증
  → Context-only Lifecycle 평가 → 출처 참조 및 가용성 검증 → ceoEvaluation
```

CEO는 최초 목표, Phase A 의사결정과 공동 승인, Phase B 운영 및 Result Review를 한 번 종합한다.
목표 정렬, 의사결정 품질, 조직 운영, 실행 효율, Governance와 위험, 결과를 평가 관점으로 사용한다.
출력은 요약, 성과·문제·위험·개선점, 한계다. Finding은 현재 호출의 Lifecycle 목록에 표시된 짧은 ID를
인용한다. Harness는 존재·중복·근거 가용성을 확인한 뒤 결과에 원본 Lifecycle Source ID를 기록한다.
존재하지 않는 참조를 추측하여 치환하지 않으며, 잘못된 참조는 유형과 Finding·Source의 배열 위치로 표현한다.
Review 출처는 해당 Review Digest를 통해 원래 Finding과 Evidence에 연결된다. 기록이 제한된 영역은
한계로 설명하고 다른 근거가 있는 판단을 이어갈 수 있다. 성과에는 가용 근거가 필요하다.

Governance는 동일 Plan과 승인 출처, 최종 통합, Review 참조 및 현재 공유 권한을 대조한다. Phase A의
자유 텍스트와 원본 파일·Patch·Worker 출력은 공유하지 않는다. Evidence 위치를 공유하려면 원래
Assignment 범위, 현재 정책·위임 및 명시적 `sharePaths`를 모두 충족해야 한다. 예약·Claim·준비·완료 및
예약부터 Claim까지의 간격만 기록에서 확인한다. 전체 실행 시간·비용·토큰과 영속화되지 않은 판단은
평가의 한계에 남긴다. `contextDigest`는 실제 평가 입력을 식별한다.

인계 준비 상태는 Harness가 최종 결과, 필수 업무, Result Review의 완료 조건으로 산출한다.
CEO는 완료 여부를 발급하거나 바꾸지 않는다. JSON, Schema, 참조와 근거 부족을 구분해 실패 코드를 반환하며
원본 Agent 응답을 보존하지 않는다. 보고서는 미완료·부정적·판단 유보 상태도 기록한다.

#### Phase B Executive Reporting

`executiveReporting: true`는 CEO Evaluation을 요구한다. `build-executive-report` Node는
같은 Phase B 실행의 Handoff, Plan ID, Result Review와 CEO Evaluation을 Application에 전달한다.
보고서 구성은 추가 Agent 호출 없이 수행한다. 초기 단계에서 조기 종료된 실행의 공통 보고는 후속 범위다.

보고서는 Ledger의 기록에서 복원한 사실, Result Review, CEO 평가를 분리한다. Plan·Review·평가·Context의
Digest와 검증된 최종 통합 기록의 Digest, Snapshot 커밋, Work Item 참조, 검증 결과 및 Artifact
Fingerprint를 연결한다. 변경 경로는 기존 공유 범위에 속하는 항목만 제공한다. 평가가 차단된 경우에도
독립적으로 검증할 수 있는 사실과 차단 원인을 담고, 검증 실패한 근거는 제외한다. 현재 공유 권한이
확인되지 않으면 보고서를 차단한다. 결과는 `executiveReport` State로 반환하며 승인이나 Delivery 권한을 발급하지 않는다.

#### Phase B Human Final Review

`finalReview: true` 또는 `finalReview: { confirm }`은 Executive Reporting을 요구한다.
같은 Graph 인스턴스와 `configurable.thread_id`에서 검토 중단을 재개한다.

1. `prepare-final-review`가 보고서 전체 Digest를 승인된 Plan 및 검증된 최종 결과 기록과 결합한다.
   변경이 있는 경우 공유 범위에서 검증 가능한 전체 Patch를 준비한다.
2. `human-final-review`가 보고서·Patch·Review 바인딩을 제공하고 Accept, Reject, Defer 선택을 받는다.
3. `finalize-final-review`가 Ledger Lock 밖에서 선택에 대한 일회용 Human Confirmation을 받은 뒤,
   현재 보고서·공유 권한·산출물과 바인딩을 재검증하고 판단을 기록한다.

Read-only 결과와 신뢰할 수 있는 미완료 보고서도 검토할 수 있다. 미완료 보고서의 수용은 정상 인계 준비 상태나
Delivery 권한을 바꾸지 않는다. Defer로 현재 실행은 종료된다. 체크포인트는 프로세스 내에 유지되며 재시작 복구는
제공 범위에 포함되지 않는다.

터미널 호스트는 Interrupt의 검토 자료를 `collectFinalReviewAction()`에 전달하고, 선택이 있으면
`Command({ resume: action })`으로 재개할 수 있다. Graph의 `confirm` 옵션에는
`confirmFinalReviewAtTerminal()`을 연결한다. 최종 판단은 `finalReviewResult`에 반환된다.

#### Phase B Final Result Delivery

`runFinalResultDelivery({ finalReviewInput, finalReviewResult })`는 Phase B가 종료된 뒤 호출자가 선택적으로 호출하는
CLI 기능이다. 별도의 Graph Node 없이 기존 Git Delivery 기능을 사용한다. Governance는 현재 정책과 정보 공유 범위,
Ledger의 수용 기록, 보고서 및 최종 산출물의 출처를 단계마다 다시 확인한다. 수용된 Read-only 결과에는 반영할 변경이
없으며, 미완료 결과와 거부·보류된 결과에는 Git 작업을 실행하지 않는다.

Apply는 Clean 상태와 승인 Base Commit에서 검증한 Patch 바이트를 Git에 전달한다. Commit은 실제 파일을 임시 인덱스에서
비교해 승인된 결과 트리와 일치하는지 확인하고, 승인된 메시지로 만든 커밋을 승인 Branch의 기존 Base에서만 연결한다.
Push는 해당 커밋이 현재 HEAD에 있으며 확인한 Branch, Remote, Push URL, Upstream이 유지되는 경우에만 수행한다.
각 작업은 별도의 일회용 터미널 확인을 거친다. 반환값의 `eligibility`, `apply`, `commit`, `push`는 부분 수행 상태를
표현하며, 이후 단계 실패 시 기존 변경이나 Local Commit을 보존한다. Organization CLI는 `--deliver` 옵션과 수용 결과가 모두 있을 때 호출한다.

#### CEO Work Decomposition

CEO는 Human이 승인한 방향을 독립적으로 완료·검증할 수 있는 하나 이상의 Work Item으로 구성하고 선행 의존성을 정의한다. 별도 업무로 분리할 판단 기준과 DAG 검증 책임은 [설계 판단 근거](workflow-responsibility-boundaries.md#phase-b-설계-판단과-책임)를 따른다.

| 구분 | Phase A CEO Staffing (Implemented) | Phase B CEO Work Decomposition (Graph Integrated) |
| --- | --- | --- |
| 목적 | 해결 방향을 판단할 분석 조직 구성 | 승인된 방향을 실현할 업무 구성 |
| 입력 | Original Human Goal / Constraints와 분석 Context | `ApprovedDecision`에서 복원된 승인 방향과 근거 |
| 출력 | `AnalysisAssignment`를 포함한 StaffingProposal | Work Item과 선행 의존성으로 구성한 Work Decomposition |
| 초점 | Specialist·분석 Context·Budget | 업무 독립성·기대 산출물·의존성 |
| 실행 권한 | 제안 이후 별도 Governance 승인·Authorization 필요 | 분해 결과와 별도로 업무별 승인·Authorization 필요 |

| 분해 형태 | 예시 | Work Item과 실행 관계 |
| --- | --- | --- |
| Type A — Single Work | 작은 작업 입력 UI의 접근성과 피드백 개선 | 독립적인 완료·검증 단위 1개. 여러 Specialist가 함께 참여할 수 있다. |
| Type B — Independent Works | 서로 독립적인 관리자 통계 화면과 알림 설정 개선 | 선행 의존성 없는 복수 업무. 권한과 변경 범위가 허용하면 병렬 실행을 고려한다. |
| Type C — Dependent Works | Backend API 계약 변경 → Frontend 연동 → 통합 검증 | 복수 업무의 선행 관계를 기록한다. 선행 산출물에 따라 후속 상세 계획이 달라질 수 있다. |

독립 업무와 의존 업무는 한 계획에 섞일 수 있다. 세 형태는 Work Item 수와 의존 관계에서 파악하므로 별도 Workflow 모드나 분류용 `type` 필드가 필요하지 않다.

**현재 Application 계약:** Phase B가 Handoff를 검증한 후 `decomposeApprovedWork()`가 Context-only Codex CEO를 한 번 호출한다. CEO에게는 원본 Goal / Constraints, 승인된 Proposal, Decisions / Comparison, Snapshot, 승인 출처 ID를 전달한다. 승인된 `executionDelegationGrant`도 포함한다. 결과는 `proposed`, `escalated`, `failed`로 구분한다. Work Item ID는 제안 내부의 의존성 참조이며 `suggestedRoles`는 역할 제안이다. Harness는 출력 구조와 의존성을 검증한다. 구조 검증은 업무 분해의 의미적 타당성을 보증하지 않는다. [Work Decomposition Application](../src/application/management/work-decomposition/index.ts)

**현재 Graph 계약:** Graph 입력은 `{ handoff: PhaseBHandoff }`다. Work Decomposition Node는 승인 쌍을 Ledger에서 다시 검증한 뒤 승인된 `ExecutionDelegation.grant`를 `executionDelegationGrant`로 Application에 전달한다. 검증 실패 시 `handoffResult`에 거부를 기록하고 종료한다. Planning 실행 옵션이 없거나 결과가 `failed` 또는 `escalated`이면 END로 종료한다. [Phase B Graph](../src/workflows/development-organization/phase-b/graph.ts)

#### Work Item / Specialist Assignment / TaskContract

| 개념 | 책임 |
| --- | --- |
| Work Item | CEO가 정의하는 업무의 목적, 기대 산출물, 선행 의존성. 구현된 Schema는 제안 내부 ID, objective, deliverable, dependsOn과 선택적 rationale·suggestedRoles를 정의한다. rationale은 업무를 독립 실행 단위로 분리한 근거이며, 작성 시 비어 있지 않아야 한다. 복수 업무 제안에서 CEO는 각 업무의 책임·산출물·검증 경계를 근거로 분리 이유를 설명한다. 선행 관계는 dependsOn에 기록한다. |
| Specialist Assignment | 특정 Work Item에서 Specialist가 담당할 역할과 작업. Work Item 수와 Specialist 수는 독립적이다. Phase B의 계획 준비는 Phase A에서 승인된 Specialist 출처를 재사용하며, 기존 `AnalysisAssignment`는 Phase A 분석 배치 계약이다. |
| `TaskContract` | Repository 변경의 수정 가능·금지 범위, Constraints, Acceptance Criteria, Verification을 구체화하는 기존 v1/v0 계약. 필요한 Human Task Approval과 Execution의 입력이다. |

CEO Work Decomposition의 종료점은 업무와 의존성의 제안이다. 계약 생성은 개별 Planning의 책임이며 실행 권한은 Governance 경계에서 확인한다. 읽기 전용 분석·설계·검토는 업무에 맞는 Context와 권한 계약을 사용한다. Repository 변경은 `TaskContract`와 필요한 Human Task Approval을 거친다. 테스트 명령처럼 Shell을 사용하는 업무는 변경 여부와 관계없이 별도의 실행 권한 검증이 필요하다.

#### R5 — Phase B Planning Coordination & Detailed Planning

- **Single Planning:** Work Item 하나의 목적·산출물을 실제 Repository Context에서 구체화하고, Repository 변경 업무라면 `TaskContract`를 구성한다.
- **Multi-Work Planning:** Work Item의 선행 관계와 상세 계획에 필요한 정보를 확인한다. 필요한 설계 정보가 충분하면 선행 업무 실행 전에도 상세 계획을 수립할 수 있다.
- **공통 Detailed Planning:** 개별 Work Item의 계획 기능을 두 경우에 재사용한다. 모든 `TaskContract`를 최초 Planning 시점에 일괄 생성할 필요는 없다.

**계약 교체 전 R5 구현 범위.** Phase B는 선택한 Work Item의 Objective·Deliverable과 승인 방향을 기존 Planner에 연결해 업무별 상세 계획을 만들었다. Work Item 단위 상세 계획 진입점은 제거했다. 당시에는 독립 v1 Planning도 유지했다. 현재 Assignment Task Detailing은 기존 Planner Loop와 계약 변환을 재사용한다.

**Step 5.3.1-R Work Item 책임.** Work Item은 승인 방향에서 도출한 목표·산출물·선행 관계 및 선택적인 분리 근거·추천 역할을 정의한다. CEO는 승인 방향, Human 제약 및 위임 범위를 고려해 업무와 완료 경계를 분해한다. Work Item에는 실행 유형이나 접근 상한이 없다. Assignment가 개별 Specialist의 목표·산출물·접근 상한을 정의하고, 별도의 Authorization이 실제 권한을 결정한다. Worker는 승인된 구현에 사용하는 내부 Runtime이다.

이전 Step 4.3은 `workType`을 사용해 읽기 전용과 수정 실행으로 분기했다. 현재 Phase B는 Assignment Plan 유무와 관계없이 직접 Work Item 실행을 차단한다. Phase B Graph는 구형 Work Item 단위 상세 계획 및 직접 실행 옵션을 입력 단계에서 거부한다. Graph는 Execution Source를 발급하지 않는다. Codex Runtime, Worktree·Scope·Verification·Evidence·Artifact 구성 요소는 유지한다.

이전 `workType`을 포함한 Decomposition은 strict Ledger Schema에서 거부한다. Digest 재발급, 레코드 수정 또는 초기화는 수행하지 않는다. 같은 Ledger 파일이 호환되지 않는 기록을 포함하면 그 파일을 사용하는 다른 Governance 조회도 실패할 수 있다.

**후속 검증.** 기존 Step 4.3의 직접 실행 통합 사례는 새 경로의 거부·무예약·무실행, 초안 보존 및 구형 Ledger 거부 사례로 교체했다. Assignment Authorization과 Runtime이 연결되면 유효한 Reservation과 Budget·중복 제어, 저장 실패의 원자성, 권한 만료·철회·Snapshot drift, 승인된 Context와 Evidence, Worker Scope·Verification·Timeout·Artifact, 검증된 결과에 따른 선행 Work Item 진행을 새 진입점에서 검증한다.

**Phase B Planning과 Execution.** `workDecomposition`은 Agent와 Timeout 설정을 받는다. `assignmentPlanning: true` 또는 주입 Agent가 설정되면 `plan-assignments`가 전체 분해 제안을 사용해 계획을 등록한다. `assignmentExecution: {}` 또는 `maxConcurrentRuns` 설정으로 실행을 활성화한다. Coordinator는 Ledger의 Plan에서 실행 요청을 구성하고 공유 동시성 한도에서 `executeAssignment()`를 호출한다. 등록 시 선행 배정의 계획 Read Scope 포함 관계와 잔여 예산을 검증한다. Read는 1회, Write는 2회로 계산한다. 수정 가능한 제안 오류에는 같은 CEO Agent로 한 차례 Revision을 허용하며 두 호출에 공통 시간 상한을 적용한다. Governance 검증 실패 시 중단한다.

**Step 5.3.1 계약 교체.** Assignment Planning은 선택된 Work Item과 승인된 Specialist 후보, 정책과 위임의 공통 접근 상한을 받는다. 각 Assignment는 `specialistId`와 `repositoryAccessCeiling`을 가진다. 선택한 모든 Work Item을 배정한다. 하나의 Work Item에 read만, write만, 또는 두 상한을 혼합해 배정할 수 있다. read/write는 업무 범위의 상한이며 실제 수정·Shell·Runtime 권한은 별도 승인에서 결정한다.

[Assignment Schema](../src/contracts/management/execution-assignment.ts)는 구조를 정의한다. [선택 범위 확인](../src/contracts/management/select-assignment-work-items.ts)과 [관계 검증](../src/contracts/management/validate-assignment-proposal.ts)은 Planning과 Governance가 공유한다. Work Decomposition과 Assignment는 [공통 의존성 검증](../src/contracts/shared/validate-dependencies.ts)을 사용한다. 승인 출처와 정책·위임에서 허용하는 배정 범위는 Governance가 결정한다.

Governance는 등록과 조회에서 승인 출처·Decomposition·Snapshot을 재검증한다. Plan ID는 Decomposition과 Staffing Binding, Snapshot, `selectedWorkItemIds`, Assignment 목록을 함께 해시한다. 기존 `executor` 형식의 Plan이 있는 Ledger는 로드에 실패하며 자동 변환·삭제·초기화는 없다. 독립 단일 Work Item 실행은 Plan이 배정된 업무를 우회 실행할 수 없다.

계획만 요청하면 등록 결과를 반환한다. 실행 옵션에는 Assignment ID별 읽기 범위와 Timeout, 선택적 동시성 한도를 설정한다.

**Step 5.2.2 Specialist 협업 실행 기반 (계약 교체 전).** 실행 설정에 Assignment ID별
`readPaths`와 `timeoutMs`를 제공하면 준비된 Plan을 기준으로 Specialist를 실행한다. 동시성 설정은 Specialist 실행과 이미 준비된 Detailed Planning 초안의 공유 동시성 한도이며 기본값은 1이다. 각 호출이 끝날 때 선행 조건과 빈 슬롯을 다시 확인한다. Worker Assignment의 상세 계획은 검증된 선행 결과가 모두 준비됐을 때 시작하며, 결과에는 Plan ID와 Assignment ID가 포함된다. 이 결과는 실행 권한이 없는 초안이다. 실행 시 저장된
Plan과 현재 Phase B 위임을 확인하고, 위임 예산을 기존 Work Item 예약과 합산한다. 별도 Assignment 예약을
기록한 뒤 Claim 시 권한·선행 결과를 다시 검증한다. 후속 Specialist는 검증된 선행 판단을 Repository 파일과
구분된 참고 자료로 받는다. 같은 Work Item의 선행 판단과 선행 Work Item의 판단은 별도 필드로 전달하며, Claim에서 Context 전체 크기를 검사한다. 결과는 Snapshot 및 승인 입력에 연결된 예약에 저장하며 Graph에는 식별자와 Digest를
기록한다. 예약 이후 실패하면 예약에 연결된 실패 단계와 Digest를 보존한다. 검증된 성공 결과만 후속 입력으로 사용한다. Context가 누락된 Assignment, Worker 및 그 결과를
기다리는 Assignment는 대기한다. Work Item별 상태를 집계한다. 선행 Work Item이 읽기 전용이고 같은 Plan의 모든 Assignment 결과가 검증·저장된 경우에만 후속 Work Item을 시작한다. Repository 변경 Work Item은 Worker 결과 및 통합 검증 계약이 연결될 때까지 선행 완료로 인정하지 않는다.
Coordination의 최상위 상태는 실패, 거부, 대기, 완료 순으로 집계하며 개별 Assignment 결과와 대기 목록도 제공한다. 실행 기록은 기존 예약 예산을 계속 차지한다. Assignment 기반 Worker 수정 및 Worktree 통합은 후속 범위다.

#### Phase B Step 5.3 — Multi-Specialist Capability & Governed Execution

**상태 — 5.3.1 및 5.3.2 읽기 실행 Implemented, 5.3.3 Task Detailing Implemented, 5.3.4 Implementation Runtime Implemented, 5.3.5 Execution Coordination Implemented, 5.3.6.1 Assignment Integration 및 5.3.6.2 Work Item Integration Implemented, 5.3.7 자동화 검증 통과, 실제 Codex·Human E2E 미검증.** [검증 기록](phase-b-e2e-validation-2026-11-27.md) 기존 모델은 분석을 Specialist에, Repository 수정 책임을 별도 Worker Assignment에 배치했다. 이 구분은 읽기 전용 협업과 기존 수정 Runtime을 단계적으로 검증하는 데 유용했지만, 개발 결과의 책임과 출처를 배정된 전문 직원에게 일관되게 연결하기 어렵다. Step 5.3에서는 CEO가 정의한 Work Item에 Frontend, Backend, UX, Security, QA 등 여러 Specialist를 배정할 수 있게 한다. 한 Specialist도 여러 Work Item에 배정될 수 있다. 배정된 Specialist는 업무에 따라 분석·설계·구현·테스트·검토를 수행한다. 기존 Codex Worker는 수정 Assignment를 수행하는 내부 Runtime으로 재사용한다.

| 개념 | 소유권과 의미 |
| --- | --- |
| Specialist | 전문성과 식별자를 가진 조직 구성원. 배정된 업무와 결과의 책임 주체 |
| Work Item / Assignment | CEO가 정의한 업무와 완료 조건, 그 안에 배정된 담당자·책임·산출물·의존성 |
| Capability | Specialist가 수행할 수 있는 기능. 이번 실행에서의 허용 범위는 별도 Authorization으로 결정 |
| Authorization | Harness가 유효한 승인·위임·정책·Snapshot·범위·예산을 검증해 개별 실행에 부여하는 권한 |
| Runtime / Verification | Runtime은 승인된 실행을 수행한다. Harness는 별도로 변경 범위·검증 결과·Evidence를 확인하고 기록한다. |

**Phase A 불변 조건.** [Staffing System Policy](../src/contracts/governance/staffing-system-policy.ts)와 [Proposal 검증](../src/application/management/allocation/analysis-assignment/flow/validation/validate-proposal.ts)은 읽기 전용·Shell 비활성화 Specialist만 허용한다. [Invocation Authorization](../src/application/governance/authorization/phase-a/permit/authorize-invocation.ts)과 Claim은 승인 Scope와 Snapshot의 Context 및 예산을 검증한다. [Codex Specialist Runtime](../src/application/specialist/analysis/agent/invoke-codex-specialist.ts)은 공급된 Context만 사용하는 읽기 전용 실행을 유지하며 Shell과 Repository 수정을 허용하지 않는다. Specialist는 독립적인 `AgentDecision`을 생성한다. 기존 Staffing Approval, Authorization, Comparison, CEO Synthesis의 의미와 계약을 유지한다. Phase B의 Repository 수정에는 유효한 ApprovedDecision, ExecutionDelegation, 개별 Assignment Authorization이 각각 필요하다.

**5.3.2.1 Identity와 Authority 분리.** 공통 `SpecialistDefinition`에는 ID·역할·기본 전문 업무를 둔다. `SpecialistAuthority`는 정책과 개별 실행 계약이 사용하는 공통 권한 표현이다. Phase A의 정책 등록과 Invocation은 기존처럼 Identity와 읽기 전용 Authority를 함께 저장·검증한다. Claim 후에는 둘을 분리해 Decision Runtime에 전달하며 Runtime은 권한 누락, 쓰기 또는 Shell 허용을 거부한다. Phase B는 승인 당시의 평면 정책 등록 항목으로 기존 Staffing Binding을 재현한 뒤 Identity만 복원한다. 이 단계에서 Phase B 읽기·수정 권한 발급은 연결하지 않는다.

**5.3.2.2 Assignment Authorization.** Governance는 엄격히 분리된 `access: "read"`와 `access: "write"` 요청을 받는다. 읽기는 `readScopes`를 정책과 위임의 읽기 범위에 각각 대조하고, 담당자는 저장된 Plan에서 복원한다. read·write 상한을 가진 Assignment 모두 동일한 읽기 정책을 적용한다. Write 요청은 `taskContractBinding`을 요구하며 실제 권한 발급은 신뢰된 TaskContract 계약을 연결할 때까지 차단한다.

Read Reservation은 공통 SpecialistAuthority의 read·Shell 비활성화와 승인 Snapshot, 위임·정책 Binding, 범위·시간을 포함한 Permit을 저장하고 예산을 한 번 소비한다. 같은 Plan·Assignment·접근 종류의 중복 예약을 거부하며, 같은 위임의 동일 Work Item은 실행을 예약한 Plan에 고정된다. Claim은 제출된 Permit과 저장된 Digest, 현재 정책·위임·Snapshot 및 남은 시간을 검증하고 사용 시각을 한 번 기록한다. 과거 기록은 저장 당시 정책으로 검증한다. 신규 실행 레코드 형식과 호환되지 않는 기존 Assignment 실행 기록은 자동 변환하지 않는다.

**5.3.2.3 실행 및 Context 경계.** 성공한 Claim을 같은 프로세스에서 한 번 소비하기 직전에 Ledger의 정책·위임·Snapshot·권한 Binding 및 만료를 재검증한다. 복사한 Permit이나 저장된 Claim으로 접근을 다시 시작할 수 없다. Harness는 승인된 Git Snapshot에서 안전한 읽기 Scope의 일반 UTF-8 파일만 제공한다. 세션 누적 최대 32개 파일, 파일당 16 KiB, 직렬화된 전체 Context 64 KiB로 제한한다. 파일 목록과 크기, `AGENTS.md` 또는 `package.json`의 내용에도 같은 범위를 적용한다.

`execute-assignment-plan`는 등록된 Plan과 선택 범위를 재검증한다. 독립 Assignment는 읽기·쓰기 상한 모두 명시적인 읽기 설정이 있으면 공유 동시성 한도에서 실행한다. 승인된 방향·현재 업무 정보·읽기 전용 Authority를 Context-only Codex에 전달한다. Harness는 실제로 제공한 파일과 행을 기준으로 Evidence를 확인하고 Snapshot·현재 권한·시간을 재검증한 뒤 결과와 Context Digest 또는 실패 단계를 기록한다.

초기 읽기 실행은 `read-completed`까지 도입했고, 이후 Write 준비(`task-prepared`)와 별도 Write
권한·구현, 실행 상태 집계, 두 수준의 통합을 단계적으로 연결했다. 구현 TaskContract가 승인 방향과
Human 제약을 보존하고 Plan·Assignment·담당 Specialist 및 승인 Snapshot에 귀속되어야 한다는 초기
설계 원칙은 유지한다. 자동 재시도·재작업·재승인은 후속 책임이다.
[현재 Assignment 생명주기](#개별-assignment-실행-생명주기)

**완료 기준.** 승인된 Specialist가 분석과 구현 업무를 수행하고, 승인 거부·실패·충돌이 후속 실행과 완료 판정에 반영되어야 한다. 격리된 구현과 통합 검증, 결과 출처와 Handoff, 기존 기록 호환성 및 Phase A 읽기 전용 회귀를 E2E에서 확인한다. [구현 순서](roadmap.md#phase-b-step-53--multi-specialist-capability--governed-execution)

## 4. Phase A → Phase B Handoff Contract

Phase 전환 검증은 Governance의 `handoff/`에서 담당한다. Phase A Specialist 실행과 Phase B Assignment
실행의 권한은 각각 `authorization/phase-a/`와 `authorization/phase-b/`에 둔다.

정상 Phase A의 기본 승인 경로는 현재 정책에 맞는 CEO 위임 제안과 한 번의 Human 동시 승인을 요구한다. 방향과 정확한 위임 범위를 승인하고 Ledger 검증을 통과하면 `phaseACompletion`에 `{ status: "completed", decision, executionDelegation }`을 기록한다. 인간은 정책 범위에서 제안을 수정할 수 있으며 실제 수정된 Grant가 확인 바인딩에 들어간다. Revision은 Synthesis와 위임 제안을 다시 생성한다. 제안 실패 시 분석과 Synthesis 결과는 보존한다.

`phaseACompletionSchema`는 Phase A의 전체 종료 결과를 표현하며, 성공 분기에는 `phaseBHandoffSchema`를 사용한다. Phase B는 이 성공 결과를 `PhaseBHandoff`로 받고 분해 전에 `verifyPhaseBHandoff()`를 호출한다. 검증은 Ledger의 실제 Human 승인, 해당 Review의 제안, Decision과 활성 위임의 연결, 현재 정책·만료 시점 및 승인된 깨끗한 Repository Snapshot을 확인한다. Work Decomposition에는 승인 방향과 `executionDelegationGrant`를 전달한다. Detailed Planning 입력의 같은 필드는 직렬화된 Grant를 받으며, Phase B의 직접 상세 계획 경로는 차단 상태다. `ExecutionDelegation`은 Human 위임 기록 전체를 가리킨다. `repositoryAccessCeiling`은 Assignment의 Repository 접근 상한이며, 개별 실행의 Authority는 별도로 발급한다. 업무별 Authorization, Reservation, Claim은 별도로 실행 적격성을 검증한다. [Governance Handoff 검증](../src/application/governance/handoff/verify-execution-handoff.ts)

Governance 내부의 `resolveExecutionHandoff()`는 원본 `SynthesisContext`와 검증된 `SynthesisProposal` 전체를 함께 복원한다. `prepareAssignmentContext()`는 그 정보를 보존한 채 Specialist 출처, Staffing Binding, 배정 가능한 접근 상한을 추가한다. Assignment Planning Agent에는 선택한 Work Item, Specialist 후보, 접근 상한을 전달한다. 읽기 실행의 Context 구성에서는 기존 Goal과 Proposal의 승인 방향을 선택해 사용한다. [Assignment Context 준비](../src/application/governance/records/assignment-plans/prepare-assignment-context.ts)

Approval의 `execution-delegation/`은 위임 제안·승인·조회와 위임 기록 검증을 담당한다. 별도 Governance 영역인 `handoff/`는 승인 결정과 위임을 복원해 전달된 쌍을 원본 기록 및 현재 정책과 대조한다. Phase A 완료 시에는 `verifyExecutionHandoff()`가 검증된 승인 쌍을 반환하고, Phase B 진입 시에는 `verifyPhaseBHandoff()`가 검증된 분석 Context를 반환한다. 두 함수는 공통 검증과 Snapshot 확인을 사용한다. Assignment 준비와 실행 권한 검증은 각자의 Ledger 트랜잭션에서 `resolveExecutionHandoff()`를 재사용하고 Snapshot을 검사한다.

공유 WorkItem과 두 Assignment의 구조는 [Management 계약](../src/contracts/management/)에서,
TaskContract와 ImplementationPlan은 [Specialist 계약](../src/contracts/specialist/)에서 정의한다.
Workflow는 이 계약들을 사용해 State와 Phase Handoff를 구성한다. Governance는 승인·위임·기록을 대조하며,
구조적 검증을 통과한 Handoff나 배정만으로 실행 권한을 발급하지 않는다.

### Phase A Data Flow

Phase A의 Node는 `PhaseANodeInput`과 `PhaseANodeOutput`을 사용한다. [`phaseADataFlow`](../src/workflows/development-organization/phase-a/data-flow.ts)는 정책 조회가 지우는 이전 결과, Specialist 반복 실행의 진행 정보, Refinement가 이어받는 분석 근거, Synthesis Revision 및 방향 승인 완료 결과를 포함한다. 실행 순서는 [Phase A Graph](../src/workflows/development-organization/phase-a/graph.ts)에서 정의한다.

각 Application 기능은 `data-flow/`에서 업무 계약을 소유한다. Analysis는 Assessment와 Refinement를, Assignment Planning은 Management가, Assignment Task Detailing은 Specialist가 소유한다. 계약이 기존 도메인 모델이나 AI Protocol을 참조하는 경우 같은 스키마를 재사용한다.

### Phase B Data Flow

개별 Assignment는 `specialist/execution`이 수행하며, 복수 Assignment의 실행 순서와 동시성은 Workflow Coordinator가 조정한다. Write Claim에서 받은 프로세스 내부 객체를 `task-execution`이 한 번 소비하고, 기존 Worktree·Scope·Verification·Artifact 절차를 실행한다. `detailAssignmentTask()`는 Phase B 수정 Assignment 실행에서 승인된 Read Session과 Execution Bounds를 전달받아 계약을 생성한다.

Read·Write Runtime 사전 검사는 Specialist Execution이 예약 전에
`task-execution/runtime/`을 호출해 수행한다. `task-execution/flow/`는 승인 Permit을 소비한 뒤
구현·검증·보고서 저장을 조정한다.

[`phaseBDataFlow`](../src/workflows/development-organization/phase-b/data-flow.ts)는 실제 Node가 소비하는 State 필드와 기록하는 결과를 선언한다. Node는 이 선언에서 입력과 출력의 필드 타입을 가져오며, Agent와 실행 설정은 Node 생성 옵션으로 전달한다. Governance의 `handoff/data-flow/`, Work Decomposition, Execution Assignment, Specialist Execution의 각 `data-flow/`에는 각 업무가 직접 사용하는 입출력 계약이 있다. 전체 Assignment의 실행 입력과 집계 결과는 Workflow Coordinator가 소유한다. 공통 `PhaseBHandoff` 스키마는 Phase A 성공 분기와 Phase B 입력에서 재사용한다. [공통 Handoff 계약](../src/workflows/development-organization/contracts/phase-handoff.ts)

| 단계 | Input | Output 및 신뢰 근거 |
| --- | --- | --- |
| Handoff | `PhaseBHandoff`의 ApprovedDecision과 ExecutionDelegation | `verifyPhaseBHandoff()`가 Ledger와 Snapshot을 검증하고 승인된 SynthesisContext·SynthesisProposal·Snapshot·분석 출처 ID를 반환한다. 분해 Node는 승인 쌍과 검증된 분석을 함께 전달한다. State는 승인 쌍을 입력에, 추가 분석을 수락 결과에 각각 한 번 보존한다. |
| Work Decomposition | 확인된 Handoff와 승인 Context, 위임 Grant | `decomposeApprovedWork()`가 Work Item과 선택적 `sources`를 생성한다. |
| Assignment Planning | 전체 분해 결과와 승인 쌍 | 승인 분석·방향을 바탕으로 배정과 Context 요청을 검증하고 Plan을 등록한다. |
| Assignment Execution | 등록된 Plan 및 승인 쌍 | Coordinator가 전달받은 Plan을 Ledger 기록과 대조한다. Claim 이후 canonical Work Item·Assignment와 읽기 Context를 프로세스 내부 Session으로 연결하고 검증된 Read·Write 실행 결과 참조와 Work Item별 실행 상태를 State에 기록한다. |

`sources`의 Specialist ID와 배열 Index는 승인된 분석을 참조한다. 분해 결과를 받을 때와 Ledger에 등록할 때 참조를 검증한다. 근거가 없으면 생략할 수 있다. 읽기 실행에는 인용된 Evidence 중 Claim으로 로딩한 파일의 경로와 행 위치만 포함한다. 이전 분석의 자유 서술은 전달하지 않으며, 참조가 읽기 범위나 실행 권한을 추가하지 않는다. 기존 기록에는 이 필드가 없어도 읽을 수 있다. 새 필드가 포함된 기록은 이를 모르는 이전 버전의 strict Schema에서 거부될 수 있다.

Assignment Planning은 분석·설계·검토에 `read`, 실제 코드 변경이 필요한 역할에 `write`를 선택한다. 새 Write Plan은 `writeDetailingVersion: 1`을 Plan Digest에 포함한다. 버전이 없는 과거 Write Plan은 기록으로 보존하고 새 실행 요청은 거부한다. 신규 실행은 Claim에서 복원한 상한으로 분기한다. Read는 기존 Specialist와 Evidence 검증을 사용하고, Write는 Governance의 Eligibility를 통과하면 바로 Task Detailing으로 진입한다. 변경이 불필요하거나 계획을 수립할 수 없으면 Planner 사유를 중단 결과에 기록한다.

신규 Plan의 `contextRequest`는 Assignment별 `readScopes`와 파일 목록 `initialReadPaths`를 기록한다. CEO는 Work Item의 목표와 분석 근거에 맞는 최소 범위를 제안하고 Governance는 두 목록을 유효한 정책·위임 범위와 대조한다. Read Session이 실제 파일을 로딩하며 초기 파일 목록은 Reservation Binding에 포함된다. Workflow의 실행 요청은 이 목록을 항상 명시한다. Read와 Write Timeout은 위임과 정책의 공통 상한으로 정한다.

기존 Plan의 `selectedWorkItemIds`와 Digest는 그대로 유지한다. `contextRequest`가 없는 과거 Plan은 승인된 Evidence 또는 허용된 파일 범위가 하나뿐인 경우 해당 파일에서 제한된 초기 요청을 구성하며, 안전한 초기 파일이 없으면 실행을 거부한다. 추가 조회는 같은 Read Session에서만 수행하며 Planner 최대 4회, 조회당 최대 4개, 누적 최대 32개, 파일당 16 KiB, 직렬화 Context 최대 64 KiB를 적용한다. 각 호출은 최초 Claim Deadline의 남은 시간을 사용한다.

Task Detailing은 기존 Planner와 TaskDraft 생성·반복 기능으로 `implementationPlan`을 작성한다. 계획은 배경, 현재 코드 구조, 목표 설계 및 순서가 있는 단계별 제목·대상 경로·지시를 담는다. Step별 수정 대상 경로의 합집합은 `allowedPaths`와 일치해야 한다. Governance는 현재 Human 제약, 승인 범위, 금지 경로와 검증 명령을 확인한다. 기존 파일은 Read Session에서 내용이 제공된 일반 파일이어야 하며, 새 파일은 승인된 Snapshot에서 기존 경로와 충돌하지 않아야 한다. Snapshot 경로 존재 확인에 사용한 전체 트리는 Planner에 전달하지 않는다.

전체 TaskContract를 누적 Context Digest 및 Read Binding과 묶어 원자적으로 저장한다. 이전 `implementationSteps` 기반 기록은 원래 Digest로 읽으며, 복원한 `task-prepared` 참조의 `planFormat`으로 `legacy-steps`와 `structured`를 구분한다. 신규 기록은 구조화된 계획을 요구한다.

실행 경로별 권한 소비와 재개는 [개별 Assignment 실행 생명주기](#개별-assignment-실행-생명주기)를
참조한다. 기존 문자열 계획은 Write 권한 발급이 거부된다.

Worker는 승인 Commit 또는 바인딩된 ExecutionBase에서 만든 격리 Worktree에서 구조화된 계약을 그대로 사용한다. Harness는 변경 경로를 검증 전후에 확인하고, 승인된 `git diff --check`는 임시 인덱스에서 제출 대상 변경을 검사한다. 성공 시 Read 준비 기록에 연결된 별도 Write 실행 기록에 결과·Patch Digest를 저장하고 복원할 때 Artifact를 재검증한다. 소비된 Claim은 결과 기록에 실패해도 자동으로 재실행하지 않는다. `write-completed`는 개별 실행 상태이며 Work Item 통합과 기능적 완료는 후속 책임이다.

`codex-worktree`의 workspace-write Sandbox는 파일별 접근 범위를 강제하지 않는다. Harness는 승인된 정확한 경로를 별도로 검증하고 실행 직전과 결과 기록 시 권한을 재검증한다. 이 경계는 실행 중 철회를 즉시 감지하거나 모든 부수 효과를 되돌리지 못한다. 원본 Working Tree에 Apply·Commit·Push를 수행하지 않는다.

Phase A의 `directionApproval: "direction-only"`와 Governance API는 방향 단독 승인과 사후 위임을 지원한다. 이 경로의 승인 기록은 기존 출처와 효력을 유지한다. 이전 Review에 검증된 CEO 제안이 없거나 위임이 사후 승인으로 발급된 경우 정상 Handoff의 근거로 사용되지 않는다. 변경 반영은 Human Change Review & Delivery의 Apply / Commit / Push 경계에서 처리한다.

**5.3.5 Assignment Result & Execution Coordination.** Coordinator는 검증된 실행 참조를 단일 `results` 배열에
모은다. 각 참조의 `workItemId`와 `assignmentId`를 등록 Plan과 대조하고, Work Item별 실행 상태는 `workItemExecutionStatuses`에
기록한다. 필수 Assignment 전부에 해당하는 결과가 있어야 `execution-completed`가 된다. 읽기에는
`read-completed`, 수정에는 `write-completed`가 필요하다. 미실행 또는 `task-prepared`는 대기이고
실패가 거부보다 우선한다. 결과 없는 기존 예약이나 Claim은 진행 중으로 표시하고 재실행을 피한다.

후속 Assignment Integration은 `planId`, Work Item별 실행 상태, `results`의 Invocation·Digest·Artifact 참조를
사용할 수 있다. `execution-completed`는 Assignment의 실행 상태다. Work Item 결과 통합, 최종 완료,
선행 결과에 의존하는 읽기와 쓰기 실행은 5.3.8에서 다룬다.

### Phase B Execution 내부 구조

#### 계층형 비동기 실행

```text
execute-assignment-plan
└─ coordinateWorkItemExecutions()
   ├─ Work Item A → coordinateAssignmentExecutions() ─┐
   └─ Work Item C → coordinateAssignmentExecutions() ─┤
                                                     ↓
                                       공유 한도 → executeAssignment()
```

Work Item Coordinator는 Ledger에서 Plan과 기존 실행 결과를 확인한다. 선택된 Work Item의
`dependsOn`을 따라 준비된 업무의 Assignment Coordinator를 호출하고, 필수 Assignment가 모두
성공하면 해당 업무를 `execution-completed`로 집계한다. Assignment Coordinator는 해당 Work Item 안에서
결과와 대기 이유를 관리하고, 준비된 신규 또는 재개 요청을 공유 한도를 거쳐 `executeAssignment()`에
전달한다. 업무와 의존성은 등록된 AssignmentPlan을 따른다.

두 Coordinator는 각 수준에서 `Promise.race()`로 다음 완료를 받아 실행 후보를 재평가한다.
A 완료 후 A에 의존하는 B는 독립 업무 C가 실행 중이어도 시작할 수 있다. 기본 동시 실행 한도는
1이며 슬롯은 개별 Assignment 호출이 점유한다. 슬롯 반환은 성공·실패·예외에 모두 적용된다.
완료 기록은 재사용하고 진행 중인 예약은 중복 실행하지 않는다. 실행 중인 호출과 추가 실행 가능한
후보가 모두 없으면 상태를 반환한다. Git 재생·Ledger 검증에는 동기 작업이 남아 있으며, Graph에는
영속 Checkpointer가 없다.
[실행 Coordinator 소스](../src/workflows/development-organization/phase-b/features/execution/coordination/)

#### 개별 Assignment 실행 생명주기

```text
executeAssignment()
├─ 신규 요청 (access: read)
│  └─ Read Runtime 사전 검사 → Read Reservation → Claim → Read Session
│     ├─ ceiling: read  → runReadAssignment() → 분석·Evidence 검증 → 결과 기록
│     └─ ceiling: write → runWriteAssignment() → prepareTaskContract()
│                         → Write 적격성·Task Detailing → 준비 계약 검증·기록
│                         → executeBoundTaskContract()
└─ 구조화된 준비 계약 재개 (access: write) → executeBoundTaskContract()

executeBoundTaskContract()
└─ Worker Runtime 사전 검사 → Write Reservation → Claim → Write Claim 소비
   → Runtime Permit 소비 → Worktree 구현·Scope·Verification → 결과 기록
```

`repositoryAccessCeiling`은 등록된 **Assignment의 접근 상한**이다. 같은 Specialist도 배정된
업무에 따라 분석 또는 구현을 수행한다. 신규 Read·Write Assignment 모두 읽기 전용 Read Session에서
시작한다. Read Assignment는 `runReadAssignment()`에서 현재 업무의 분석 결과를 검증·기록한다.
Write Assignment는 `prepareTaskContract()`에서 Write 적격성을 검사하고, Task Detailing과 추가
조회에서 Read Session을 사용하며, Context Digest와 Read Binding에 연결된 준비 계약을 저장한다.
실제 수정은 별도 Write Reservation과 Claim을 거친다.

구조화된 `task-prepared`를 복원한 경우 Coordinator는 기존 TaskContract Binding으로 Write 요청을
만든다. 이 경로는 새 Read Session과 Planner 호출을 생략한다. Read·Write는 각각 실행 예산을
소비하며 Write에는 별도 Claim Deadline을 적용한다. `writeTimeoutMs`가 없으면 `timeoutMs`를 사용한다.
[개별 실행 소스](../src/application/specialist/execution/flow/execute-assignment.ts)

#### 선행 결과 확인과 Context 전달

```text
선행 실행 상태 → Coordinator의 후보 선정
              → hasShareableAssignmentPredecessors() (의존 후보 사전 확인)

등록 Plan + Ledger 실행 기록 → resolveAssignmentPredecessors()
  ├─ 공유 가능한 실행 결과 → loadAssignmentReadContext() → 분석 / Planner
  └─ writePredecessorRecords → Authorization Binding의 ExecutionBase 구성
```

Work Item 후보는 선행 Work Item의 필수 실행이 모두 성공해야 열리고, Assignment 후보는 직접
선행 Assignment의 성공도 확인한다. 의존 후보에 대한 사전 확인은 Governance의 공유 범위와 Artifact를
검사한다. Reservation은 현재 Handoff·정책·위임과 선행 조건을 재확인하고 Binding을 구성한다.
Claim과 Read Session·Write 실행의 사용 시점에도 현재 기록에서 선행 조건과 Binding을 재검증한다.
Read Session의 최초 조회에서 공유 결과와 승인 파일을 Context에 담는다. 추가 Inspection은 현재 권한을
재검증하고 최초 공유 결과를 유지한 채 같은 기준에서 허용된 파일을 추가한다.
재귀 탐색은 등록된 관계를 따라가며 준비 계약만 있는 Write, 실패, 범위를 벗어난 공유를 차단한다.

```typescript
assignmentPredecessorResults: AssignmentDependencyResult[];
workItemPredecessorResults?: WorkItemPredecessorResult[];
```

`AssignmentPredecessorResult`는 `ReadAssignmentPredecessorResult`(`read-completed`, 검증된
분석)와 `WriteAssignmentPredecessorResult`(`write-completed`, 계약·Patch 식별자·검증 근거)의
합타입이다. `AssignmentDependencyResult`는 직접 Read·Write에 `dependencyKind: "direct"`를,
직접 Assignment나 Work Item에 이미 포함되지 않은 간접 Write에 `"transitive"`를 붙인다.
간접 Read 내용은 공유하지 않는다. `WorkItemPredecessorResult`는 Work Item ID, Digest와 해당
업무의 모든 필수 Read·Write 성공 결과를 `assignmentResults`에 담으며 업무 소속에는
`dependencyKind`를 붙이지 않는다. 공유 정보는 참고 자료로 전달하며 수신자의 Read Scope와
Context 상한을 적용한다. Worker 자유 텍스트는 제외한다.
[버전별 Binding 호환성](architecture.md#승인-snapshot과-선행-변경을-반영한-실행-기준)

#### ExecutionBase 구성과 사용

```text
승인 Snapshot C0 + 위상 순서의 writePredecessorRecords
→ bindAssignmentReadExecution() → deriveGovernedExecutionBase()
→ 파생 Commit + 선행 Invocation·Digest → Read Authorization Binding
→ Read Session의 파일·Inspection 기준 → 분석 또는 준비 계약
→ Write Binding에서 재구성·동일성 검증 → Worker Worktree의 시작점
```

C0는 승인과 Plan의 기준으로 보존한다. 선행 Write가 있으면 Governance가 검증된 Patch를 격리
환경에서 조상부터 한 번씩 재생하고 각 Patch의 원래 기준과 출처를 확인한다. Read 예약의 Binding
구성에서 실제 실행 기준을 확정하며, Claim과 사용 시점의 재검증에도 같은 기준을 재현한다.
Read Session은 이 커밋에서 승인 파일을 로딩하므로 분석과 상세 계획에 실제 선행 변경이 반영된다.
Write 예약의 `bindAssignmentWriteExecution()`은 같은 기준을 재구성해 준비 계약의 원본 Read 실행
기준과 일치하는지 검사한다. 선행 Write가 없으면 C0를 쓴다. 재생이나 검증에 실패하면 후속 실행은
차단된다. 파생 Git 객체는 내부 ref에 보존하며 원본 Branch와 Working Tree는 유지한다.

#### Execution과 Integration의 결과 경계

```text
Assignment 실행 결과 → Work Item 실행 상태 → 후속 Work Item 실행 가능
                        ↓ 전체 실행 종료 후 통합 옵션 적용
                  Assignment Integration → WorkItemResult
                        ↓
                  Work Item Integration → FinalResult
```

후속 실행은 Ledger의 완료 결과와 검증 가능한 파생 기준을 사용한다. `execution-completed`는
필수 Assignment가 모두 성공했다는 실행 상태이며 `WorkItemResult`는 별도 통합 산출물이다.
실행이 끝난 뒤 Assignment Integration은 완료 업무만 통합하고, Work Item Integration은 선택된
업무가 모두 유효한 성공 기록을 갖는지 확인해 최종 산출물 또는 대기·실패를 반환한다.
통합 결과에서 실행 Node로 돌아가는 Edge는 없다.

**5.3.6.1 Assignment Integration.** `assignmentIntegration: true`를 설정하면
`execute-assignment-plan` 후 `integrate-assignments`가 개별 실행 완료 Work Item을 처리한다.
다른 Work Item이 대기하거나 실패해도 완료된 Work Item은 독립적으로 통합한다.
State에는 `workItemExecutionStatuses`와 별도로 `workItemResults`를 기록한다.

Application은 Ledger에서 Plan과 결과를 다시 확인한다. 읽기 전용 업무는 Invocation과 Digest만 연결한다.
수정 업무는 해당 Plan의 승인 Snapshot과 실행 보고서·Patch Digest를 대조하고, 확인한 Patch 바이트를
Assignment 의존 순서에 따라 새 격리 Worktree에 적용한다. Patch별 실제 변경 경로와 통합 범위를 검사하며, 승인된
검증 명령은 중복 제거하여 실행한다. 성공한 경우 `base-commit.txt`, `changes.patch`, `result.json`과
Fingerprint를 반환하고 통합 Worktree를 제거한다. 확정된 WorkItemResult는 새 Snapshot 또는 추가 권한을 발급하지 않는다. 읽기 선행 조건은 별도로 확인한다.

통합은 기존 실행 Artifact에 대한 로컬 Git 작업이며 새 Worker 권한이나 Assignment 예산을 예약하지 않는다.
현재 승인·정책·Snapshot과 위임 만료, 정책·위임의 시간 상한을 적용한다. 별도 통합 예산은 현재 정책에
정의되어 있지 않다. 지원되는 `git diff --check`는 Patch 검사 범위의 결과만 제공한다.

**5.3.6.2 Work Item Integration.** `workItemIntegration: true`는 `assignmentIntegration: true`와 함께
설정한다. `integrate-work-items`는 개별 Work Item 통합 후 실행하며, 개별 통합 대상이 없어도
전체 통합이 요청된 경우 등록된 Plan을 확인한다. 실패한 통합은 `failed`, 필수 결과가 누락된 경우는
`pending`과 누락 ID 목록으로 `finalResult`에 기록한다.

Governance는 성공한 WorkItemResult를 승인과 위임, Plan, Snapshot, Assignment Invocation 및 Digest와 연결해 저장한다.
이전 Ledger는 기존 형식 그대로 읽는다. 이전 WorkItemResult가 State에만 남아 있으면 최종 통합의 출처로 사용하지 않으며,
필요한 경우 기존에 기록된 Assignment 결과로 Work Item 통합을 수행해 Ledger 기록을 생성한다.
최종 통합은 선택된 Work Item의 기록을 확인하고, 변경이 있으면 각 Work Item의 통합 Patch를
의존 순서에 따라 원래 승인 Snapshot에서 시작하는 새 Worktree에 검증·적용한다. 결과는 `read-integrated` 또는 `write-integrated`이며
Work Item의 기록 Digest를 포함한다. 수정 결과는 최종 Patch·보고서 Fingerprint와 변경 경로를 추가로 포함한다.
후속 평가에서는 `getIntegratedAssignmentSources()`로 원본 분석·Evidence와 구현 계약·Artifact를 조회한다.
이 조회는 위임 만료 후에도 승인된 과거 기록을 읽을 수 있으며, 현재 Repository 접근이나 통합 실행 권한을 발급하지 않는다.

**Execution Assignment CEO.** `assignmentPlanning: true`는 Context-only Codex CEO를 사용한다.
`AssignmentPlanAgent`를 주입하는 기존 옵션도 지원한다. 옵션을 생략하면 배정 단계까지 진행하지 않는다.
배정 Context에는 승인된 Goal과 제약, ApprovedDecision 및 Synthesis, Specialist Decisions와 Comparison,
Phase A 배정 목표, 선택된 Work Item 및 현재 정책·위임의 교집합과 남은 실행 예산을 포함한다.

CEO는 필요한 산출물에 따라 동일 Work Item 내부의 `dependsOn`을 제안한다. Work Item 간 의존성은
기존 업무 분해를 따른다. 기존 분해로 필요한 협업을 표현할 수 없으면 차단 사유를 반환한다.
기본 CEO의 각 배정에는 Specialist·접근 선택의 근거와 의존성별 필수 산출물이 포함된다.
Harness는 의존성 ID와 근거의 정확한 대응, 순환, 배정 범위와 선택적 Phase A 출처를 검증한다.
배정의 의미적 적합성은 이 구조 검증으로 판정하지 않는다.

**5.3.8 Specialist Collaboration.** 의존 후보의 검증, Context 전달, 파생 기준 적용은
[Execution 내부 구조](#phase-b-execution-내부-구조)에 정리한다. 이 단계에서 선행 읽기·쓰기 결과를
후속 업무에 연결하고 Patch 출처를 추적하도록 확장했다. Phase A Evidence의 기존 위치는 공급 파일이
원본과 일치할 때만 유지한다.

Assignment Integration은 동일 업무 내 의존 순서로 Patch를 적용하고, 외부 선행 기준 대비 Work Item 자체
변경만 Artifact로 보존한다. Work Item Integration은 C0에서 업무들의 Patch를 의존 순서에 따라 한 번씩
적용한다. 동일 파일을 정상적으로 이어서 변경한 경우 경로와 출처를 보존하며, 적용 실패 시 실제 Git 오류의
범위에서 충돌 정보를 반환한다. 파생 기준 준비 실패는 후속 실행을 차단한다.

**Step 10.2-1 — Execution Delegation 발급:** 먼저 `configureExecutionSystemPolicy()`로 Repository별 실행 상한을 제시하고 별도의 일회용 Human Confirmation으로 정책 버전을 등록한다. 정책과 위임은 읽기·쓰기 각각에 File / Directory Scope를 지정하며, 명시된 검증 명령과 실행 횟수·시간 상한을 포함한다. R4의 PathScope 구조와 경로 경계 기반 포함 규칙을 사용한다. 기존 `readPaths`·`writePaths` 기록은 저장 형태를 보존하며 정확한 File Scope로 해석한다. Directory 권한에는 명시적 승인이 필요하다. 초기 명령 식별자는 고정 argv의 `git diff --check`만 지원한다. 승인된 실행 정책이 없으면 위임을 발급할 수 없다.

Phase A의 `approve` Action에 실행 위임을 포함하면 승인 바인딩이 정책 버전과 정확한 위임 범위·만료 시점을 포함한다. 확인 콜백은 이 Action을 인간에게 보여 주고 같은 바인딩의 Receipt를 받아야 한다. Governance는 확정 직전에 현재 정책을 다시 확인하고 Direction Resolution, `ApprovedDecision`, `ExecutionDelegation`을 한 번에 저장한다. 방향 단독 승인은 기존 형태를 유지한다.

Human Direction Review 대상에서는 Synthesis가 제안한 방향과 검증된 분석을 바탕으로 CEO가 예상 실행 상한을 별도로 제안한다. 제안은 읽기·쓰기 PathScope, Shell 명령, 횟수·시간 예산, 유효기간, 근거와 분석 출처를 포함하며 Synthesis digest와 정책 버전에 연결된다. 정책이 없거나 제안이 유효하지 않으면 Review는 방향만 표시한다. 제안은 검토 자료로 저장되며, 인간이 선택하거나 수정한 실제 Grant는 만료 시각을 포함한 별도 `executionDelegation` Action으로 제출하고 확인한다. 방향 수정 후에는 새 Synthesis에 대해 다시 제안한다.

방향 단독 승인 후 필요한 경우 `approveExecutionDelegation({ approvedDecisionId, repositoryPath, grant })`로 별도 위임 확인 요청을 준비한다. 새 Receipt를 함께 전달하면 기존 Decision·Repository Snapshot·실행 정책과 정확한 위임 내용에 바인딩된 사후 발급 기록만 저장한다. 같은 Decision에는 위임 하나만 발급하며, 만료나 철회 후 재위임은 별도 정책 결정으로 남긴다.

`getExecutionDelegation(approvedDecisionId)`은 Decision과 Human 확인 출처에 연결된 기록을 복원한다. 정책 교체는 이전 버전의 위임을 `superseded`로, Human 확인을 거친 정책 비활성화는 기존 위임을 `revoked`로 처리한다. 발급 기록은 보존하며 새 정책은 기존 위임을 활성화하지 않는다. 만료 시점은 상태와 별도로 확인한다.

**Step 10.2-2 — 이전 Work Item Execution Authorization:** Phase B의 내부 분해·계획 Node는 Handoff 검증 후 성공 결과를 Governance Ledger에 등록한다. 분해 바인딩은 ApprovedDecision과 Work Item 전체를, `executionSourceId`는 분해·지역 Work Item ID·TaskContract digest·승인 Snapshot을 연결한다. 계획 전후에 승인된 깨끗한 Snapshot을 확인한다. 완료된 계획은 Ledger의 최신 공동 승인, 위임과 정책의 상한 및 TaskContract의 적합성을 같은 트랜잭션에서 검증한 뒤 출처를 저장한다. 실패 시 완료된 계획과 차단 사유를 보존하고 후속 계획을 중단한다. 당시 방향 단독 승인도 독립 분해에 사용할 수 있었다. 현재 분해 Node는 공동 승인 Handoff를 요구한다. 내부 등록 함수는 Governance 공개 API에 포함하지 않는다.

실행 권한 검증은 Ledger에서 Human Direction Approval과 위임, 현재 정책 및 계획 출처를 복원한다. 요청 경로는 정책과 위임의 Scope 안에 있고 승인 commit이 추적하는 일반 파일이어야 한다. 작업 트리에서 Symlink를 통해 해석되는 경로는 거부한다. 선행 업무가 없는 Work Item만 지원하며 쓰기 경로와 Verification 명령은 각각 `task.allowedPaths`와 `task.verification`에서 가져온다.

이전 직접 실행 API는 동일 Ledger 트랜잭션에서 요청과 예산을 체크하고 `reservedAt`과 `claimedAt`을 함께 기록했다. 과거 예약과 Digest는 변경 없이 보존하며, 미사용 예약도 예산과 동일 Work Item 중복 제한에 포함한다. 과거 Permit을 소비하는 분리 API는 제거되었다. 프로세스가 저장 후 종료되면 Worker가 시작되지 않아도 사용 기록은 보존된다. Ledger 잠금은 Git 상태나 Worker 프로세스를 잠그지 않는다.

**현재 실행 경계:** 직접 Work Item 요청은 Assignment 입력 경계에서 거부한다. 이전 실행 출처와 예약은 Ledger의 역사적 검증 및 중복·예산 계산에 남는다. 5.3.4의 Write Assignment는 소비된 Claim을 통해 기존 Worktree·Scope·Verification·Evidence·Artifact 기능을 사용한다.

`codex-worktree`는 Codex가 승인 Commit에 고정된 Worktree에서 파일을 탐색·수정하고 일반 개발 명령을 실행하는 권한이다. 승인 요청은 Worktree 밖의 읽기 노출 가능성과 사후 검사 한계를 명시한다. 이 모드는 `workspace-write`, 승인 승격 금지, 도구 네트워크 비활성화 및 임시 쓰기 루트 제외를 설정한다. Worktree에는 외부 의존성을 연결하지 않는다. Codex 자체의 모델 통신과 시스템 설정은 신뢰 경계에 남으며, Worktree는 파일별 읽기 제한이나 모든 프로세스 부작용의 격리를 보장하지 않는다. `task.allowedPaths`와 `task.forbiddenPaths`는 최종 변경의 사후 검사에 사용하며, 일시적인 쓰기나 외부 부작용을 되돌릴 수 없다.

`shellCommands`는 Harness의 독립 Verification 상한이다. Harness는 승인된 `git diff --check`만 고정 argv로 실행하며, 이 목록은 Codex 내부 개발 명령을 제한하지 않는다. 작업 공간 준비·Worker·Verification에는 공통 실행 시간 한도와 위임 만료 시각을 적용한다. 실패 Evidence와 Artifact는 Repository 외부에 보존한다. 원본에 자동 Apply·Commit·Push하지 않는다.

## 5. Graph State & Output Ownership

### 목표 소유권

다음 표는 책임 구분이며 각 Graph나 Output Schema가 구현됐다는 뜻이 아니다.

| Graph | 내부 State 책임 | 상위에 공개할 Output의 의미 |
| --- | --- | --- |
| Development Organization | Human Goal, Repository, Phase 간 전달·전체 진행 제어 | Organization Result: 전체 결과와 종료 의미 |
| Phase A | Staffing, Decisions, Comparison, Synthesis, Direction Governance | Phase A Outcome: 방향 승인 또는 명시적인 미완료 결과 |
| Phase B | Work Plan, Assignments, Execution, Verification, Progress | Phase B Outcome: 업무 결과·검증·진행 평가·보고에 필요한 결과 |

각 Subgraph는 내부 실행 State를 소유하고, 상위에는 전환·결과 판단에 필요한 데이터만 공개한다.
Organization State는 아래 필드에 Phase별 종료 요약을 담는다. Phase 내부 채널은 각 Subgraph가 소유한다.

### 현재 Phase A StateSchema와 Stage별 결과

| 코드 | 현재 실제 필드 / 관계 |
| --- | --- |
| [Organization State](../src/workflows/development-organization/state.ts) | `goal`·`repositoryPath`를 입력으로 받는다. `phaseA`·`phaseB` 요약, `handoff`, `outcome`을 보존한다. |
| [phaseAState](../src/workflows/development-organization/phase-a/state.ts) | 공통 입력과 `policyLookup`, `staffingResult`, `approvalResult`, `specialistDecisionsResult`, `decisionComparisonResult`, `synthesisResult`와 synthesisAssignments·준비된 요청·현재 Index·수집 Decision·Comparison 입력/결과를 소유 |
| 같은 파일의 `specialistDecisionsResult` | Stage 3: completed와 비어 있지 않은 AgentDecision[] 또는 failed / preflight·authorization·claim·decision / reason·assignmentId? |
| 같은 파일의 `decisionComparisonResult` | Stage 4: completed / comparison, skipped / insufficient-decisions, failed / reason. 기존 Comparison Schema 재사용 |

이전 staffingSetupState / staffingSetupOutput의 내부 상태·결과 Schema를 Phase A에 통합했다.
개별 Phase A Graph는 Phase A State를 반환한다. 상위 Organization은 그 결과에서 `phaseACompletion`만 Phase 전환의 후보로 읽고 Governance에서 검증한다.

Stage 1의 `staffingResult`는 proposed / failed / escalated를 표현한다. Stage 2의 `approvalResult`는
approved / delegation-scope-exceeded / denied를 표현한다. 정책 조회 실패는 `policyLookup`에
보존한다. Graph는 proposed일 때 승인 평가를 수행하며 approved일 때만 Preflight로 진행한다.
호출자는 Phase A State의 Staffing 및 Approval 결과를 읽는다. Phase B 진입은 별도의 완료 Handoff 검증을 요구한다.

Stage 3은 전체 준비 요청의 Decision 생성·검증이 끝나고 비어 있지 않은 묶음일 때만 완료한다.
Preflight·Authorization·Claim·Decision 실패는 즉시 종료하고 이후 Invocation / Stage 4를 실행하지 않는다.
완료되지 않은 묶음은 성공으로 노출하지 않으며 중간 collectedDecisions를 비운다.

Stage 4는 Stage 3의 완료 결과를 입력받는다. 단일 Decision이면 기존 compareDecisions()를 호출하지 않고
skipped / insufficient-decisions를 기록한다. 복수 Decision은 기존 v3 Comparison / Reference 검증을 거쳐
completed / comparison 또는 failed / reason을 기록한다. Comparison 실패 시 Stage 3의 completed와 검증된
Decision 및 collectedDecisions를 보존하며 Stage 3을 실패로 바꾸지 않는다.
이 경우 전체 성공으로 판단하거나 향후 Synthesis / 승인으로 진행해서는 안 된다. 현재 Phase A는 completed 또는 단일 skipped일 때만 Stage 5로 진행한다. 최종 Phase A Outcome은 아직 없다.

preparedSpecialistRequests와 currentSpecialistIndex는 전체 Preflight를 통과한 요청과 다음 실행 위치,
collectedDecisions는 Stage 3의 중간 수집 데이터다. specialistComparisonContext는 저장 Scope에서 확인한
원본 Goal / SHA를 Stage 4에 전달한다. 기존 specialistComparison 채널은 Stage 4 결과와 중복되어 제거했다.
새 invoke의 정책 조회 Node는 Stage 3·4 결과와 준비 요청·Index·수집 Decision·Comparison Context를 모두
초기화하므로 이전 성공 결과나 Claim을 재사용하지 않는다.

**공개 State 계약 변경:** specialistDecisionsResult에서 comparison 필드와 comparison 실패 단계를 제거했다.
Comparison 소비자는 decisionComparisonResult를 확인해야 한다. 기존 SpecialistDecisionsWorkflowResult 이름은
Stage 3 의미로 유지하고 DecisionComparisonStageResult 타입을 공개한다. Stage별 결과는 Graph State에서 조회한다.
분리 이유와 이전 계약은 [결합 계약과 분리 이유](workflow-responsibility-boundaries.md#현재-결합-계약과-분리-이유)에 남긴다.

Agent, timeout, maxRounds, Human 콜백과 directionApproval은 실행 옵션이며 Graph 생성 시 Node closure로 전달한다.
일회용 HumanConfirmation은 Node의 지역 변수에서 소비하고 State에 저장·직렬화하지 않는다.
State는 실행 데이터이며 Governance Ledger의 신뢰 기록을 대체하지 않는다. Schema 통과나 State의 승인
표시만으로 호출 권한을 부여하지 않으며 현재 Specialist 경로도 저장 Scope·Reservation·Claim을 재검증한다.
향후 Checkpoint로 State를 저장·복원하더라도 Ledger의 승인·권한 기록을 대체하지 않으며 재개 시점의
필요한 권한 검증을 생략하는 근거가 되지 않는다. 현재 Human Direction Review의 동일 프로세스 Interrupt / Resume만 구현했고, 영속 Checkpoint / 장애 복구는 미구현이다.

### 현재 Phase B StateSchema

`phaseBState`는 `handoff`, `handoffResult`, `workDecompositionResult`, `assignmentPlanResult`, `assignmentExecutionResult`, `workItemResults`, `finalResult`를 소유한다. 공개 입력은 Phase A의 성공 결과인 `PhaseBHandoff`를 받는다. Assignment Plan과 실행 권한의 신뢰 근거는 Governance Ledger에서 확인한다. [Phase B State](../src/workflows/development-organization/phase-b/state.ts)

## 6. Graph / Subgraph Boundary Principles

Node의 실행·분기·실패·신뢰/재실행 판단 기준과 9개 실제 Node의 검토 근거는
[Graph Node 책임 경계](workflow-responsibility-boundaries.md#3-두-번째-경계--graph-node)에 모았다.
현재 Graph는 Assignment 반복·실패 종료·Comparison 진입을 제어하며 Application 내부 Loop는 이전하지 않는다.

Approval / Authorization / Claim / Evidence / Comparison의 호출·정책 소유권과 Preflight 중복 검토는
[Application과 Workflow 경계](workflow-responsibility-boundaries.md#4-세-번째-경계--application과-workflow)를 따른다.
현재 구조를 유지·조정할 판단과 실제 구현 사실을 구분한다.

### Graph / Subgraph 분리 기준

분리의 근거는 다음 실행 요구다. 폴더 이름이나 업무 이름만으로 Subgraph를 만들지 않는다.

- 독립적인 실행 목적과 완료 조건이 있는가?
- 내부 State와 공개 Output의 차이가 의미 있는가?
- 여러 단계의 조건부 분기나 반복 실행을 별도로 조정해야 하는가?
- 중단·재개 및 실패 복구의 독립적인 경계가 필요한가?
- 실제 실행 단위의 재사용 요구가 존재하는가?

다음은 현재 Organization 실행 경계다. Delivery는 상위 Graph가 종료된 뒤 CLI 또는 호출자가 선택한다.

```text
DevelopmentOrganizationGraph
├── PhaseAGraph
│   ├── Policy / Staffing / Approval Nodes
│   ├── SpecialistAnalysis
│   ├── CEOSynthesis
│   └── HumanDirectionGovernance
└── PhaseBGraph
    ├── CEOWorkDecomposition
    ├── AssignmentExecution
    ├── Integration / Result Review
    ├── CEO Lifecycle Evaluation / Executive Report
    └── Human Final Review
```

| 실행 단위 | 현재 판단 / 검토 방향 |
| --- | --- |
| Phase A / Phase B | 독립 실행 또는 상위 Organization의 체크포인트를 상속하는 Subgraph로 실행 |
| Staffing / Approval | 별도 Staffing Setup Graph를 제거하고 Phase A Node 실행 과정으로 통합. CLI 호환성만을 위해 별도 Graph를 유지하지 않음 |
| Specialist Analysis | 현재 일반 Node와 Phase A Edge로 Preflight·반복·실패·Comparison을 제어. 함수형 Orchestrator와 별도 Subgraph는 없음 |
| Assignment Execution | Phase B의 업무 모델·권한·검증·반복 및 복구 요구가 정해질 때 검토할 Subgraph 후보 |
| CEO Synthesis / Human Direction Governance / Progress Evaluation | 우선 일반 Node와 조건부 Edge 관점에서 검토. 독립 실행 요구가 생길 때 분리 여부 판단 |
| Human Final Review / Delivery | Final Review에서 Graph를 종료하고, 선택적 Git 반영은 호출자가 별도로 수행 |
| Executive Report | 옵션으로 실행하는 결정론적 Node. 결과는 Phase B State에 보존 |

기존 Staffing CLI 범위를 보존해야 한다는 요구와 Subgraph가 최선이라는 판단은 구분한다.
CLI는 필요한 실행 단위를 호출할 수 있어야 하지만 그 사실만으로 독립 Subgraph를 정당화하지 않는다.
Graph별 디렉터리 응집성과 런타임 Subgraph 도입도 다른 판단이다. 현재는 Application 기능 소유권에 맞춰
features/ 아래 staffing / governance / decision / comparison 영역의 nodes/에 실제 Node를 배치한다.
Workflow 전용 Preflight 검증과 단일 실행 보조 함수는 features/specialist-analysis/validation, features/specialist-analysis/execution에 둔다.
entrypoints/는 외부 Graph 호출 인터페이스, features/는 기능별 내부 실행 모듈을 분류한다.
features/는 새 Application 계층이 아니며 이번 이동은 실행 구조가 아닌 디렉터리 분류 기준의 정리다.
당시 디렉터리 정리에서는 실행 계약을 유지했다. 후속 Step 2에서 Stage 3 / 4의 결과·완료 순서를 분리했으며 후속 Step 3에서 Preflight 조회를 단일화했다. Specialist별 순서·반복·실패·Comparison 진입은 Phase A Edge가 소유한다.
이 배치가 Stage별 디렉터리나 Application 폴더 복제를 요구하지 않으며 Assignment Execution 등의 분리는 후속 실행 요구로 검토한다.

## 7. Current Implementation vs Target Architecture

구현 상태의 근거는 공개 API·Graph / CLI 호출·StateSchema·관련 테스트 코드다. 문서의 Planned 표기나
CLI 노출 여부만으로 Application 구현 여부를 판정하지 않는다.

| 항목 | 코드에서 확인한 현재 상태 | 전체 Workflow 통합 수준 |
| --- | --- | --- |
| LangGraph Runtime / Phase A Graph | [createPhaseAGraph](../src/workflows/development-organization/phase-a/graph.ts) 구현 | 정책 → Staffing → Approval → 분석·평가 → Synthesis → Human Direction Review |
| Staffing / Approval Nodes | 정책 조회·Staffing·승인 평가·Human 확인 4개 Node 구현 | 기존 Application 호출·최소 선행조건·State 업데이트. 별도 Setup Graph나 결과 수집 Node는 없음 |
| Staffing / Governance | [Staffing API](../src/application/management/allocation/analysis-assignment/index.ts), [Governance API](../src/application/governance/index.ts) 구현 | Proposal Finalization, 위임 승인·Scope 발급, Authorization / Reservation / 일회 Claim 제공 |
| Specialist Decisions / Comparison | [Phase A Graph](../src/workflows/development-organization/phase-a/graph.ts)의 일반 Specialist Node / Edge가 기존 Governance·v2 / v3를 조합 | 순차 반복·Fail-fast는 Edge가 제어. 단일 Decision은 Comparison 생략 |
| Task Detailing / Execution | [Assignment Task Detailing](../src/application/specialist/task-detailing/index.ts), [Task Execution](../src/application/task-execution/index.ts) | 승인된 Phase B Assignment 경로에서 사용 |

현재 Stage 3 실패 단계는 preflight / authorization / claim / decision이며 미완료 묶음을 성공으로
반환하지 않는다. Stage 4 실패는 별도 decisionComparisonResult에 기록한다. Claim 세부 거부 원인은 구분하지
않는다. Budget은 예약 시 소비하고 실행 실패 후 Claim 자동 취소·재시도·환불은 제공하지 않는다.
Stage 3 / 4 결과를 전체 Organization의 성공·실패 Schema로 확장하지 않는다.

### Stage 1 / 2 책임 정리 — Step 4 적용

이전 staffingApprovalResult 결합 State와 Collect Node는 제거했다. 내부 Stage 결과는 독립적으로 유지하며
Graph는 결과별 실행 분기를 맡고 호출자는 Stage별 결과를 읽는다. Phase A의 최종 분기는 방향 승인 및 Handoff 결과가 표현한다.

**Planned / Not Integrated:** 전체 Organization Graph, 자동 Phase 전환 및 영속 Checkpoint 기반 복구. Phase B 내부 통합 및 Executive Reporting은 선택적으로 실행된다.

테스트 근거는 [Phase A Graph 테스트](../src/workflows/development-organization/phase-a/tests/graph.test.ts),
[Phase A 통합 테스트](../src/workflows/development-organization/phase-a/tests/phase-a.integration.test.ts)와
[CLI 테스트](../src/cli/cli.e2e.test.ts)에 있다. Node / Edge 분기·State 갱신,
승인 대기·거부·위조 확인·정책/Repository 변경 검증과 CLI 실행 범위의 시나리오가 존재한다.
이는 mock TTY / Codex transport를 사용한 검증이며 실제 Human·Codex·전체 조직 E2E 또는 프로세스 재시작 복구 검증을 의미하지 않는다.

### 실행 및 승인 경계

부분 실행 대상과 승인 전용 CLI는 제거했다. 운영자 CLI는 Governance 관리 기능을 제공한다.
실행 이력의 승인 기록, Snapshot, Context, Assignment 및 Budget은 Graph 진입점과 독립적으로 검증한다.

## 8. Architectural Invariants

1. Human이 최종 승인 권한을 가진다. CEO의 제안이나 Graph 라우팅은 승인이 아니다.
2. Harness가 Authority / Scope / Budget / Context / Evidence / Verification과 승인 허용 규칙을 소유한다. LangGraph는 이를 대신 판단하지 않는다.
3. Specialist에게는 승인·검증된 Context만 전달한다. 전체 Graph State를 전달하거나 현재 read-only 권한을 확대하지 않는다.
4. Staffing Approval, Direction Governance, Task Approval, Human Change Review / Delivery Approval은 대상·효과가 다르다. 앞선 승인은 후속 승인·실행 권한을 대체하지 않는다.
5. 기존 Application을 재사용하며 Workflow에서 Domain 판단·검증·권한 로직을 중복 구현하지 않는다.
6. Checkpoint는 실행 재개용 상태다. Governance Ledger의 신뢰된 승인·권한 기록이나 장기 Evidence 보존을 대신하지 않는다.
7. Resume / Retry / Replay의 중복 실행·Scope 발급·Worker·Apply / Commit / Push 부작용을 별도로 설계·검증한다. 현재 exactly-once / crash recovery를 보장하지 않는다.
8. 원본 Goal / Constraints와 Repository 기준의 연결을 보존한다. 기준 상태가 바뀌면 실행 적합성을 다시 검증한다.
9. Schema / Evidence reference 검증과 판단의 의미적 타당성을 구분한다. 실행 완료는 Agent 품질이나 다중 Agent 우위의 증명이 아니다.
10. Stage는 Application의 기능 소유권에 기반한 업무 목적·완료 조건이며 Node / 파일 / Application과 1:1로 강제하지 않는다.
11. Graph는 Workflow 수준의 실행·반복·분기를, Application은 내부 업무 판단·검증과 필요한 내부 Loop를 소유한다.
12. Stage의 성공과 다음 Stage 진입 허용, Graph 종료를 구분한다. 실패·대기·거부·Escalation·생략을 성공으로 바꾸지 않는다.

## 9. 설계 판단의 발전과 현재 유효 범위

아래 단계별 기록의 실행 대상과 CLI는 각 단계 당시의 구조다. 현재 실행 계약은 위 Phase A 및 Handoff 절을 따른다.

기존 구현 이력은 [Architecture의 Runtime Foundation](architecture.md#97-langgraph-minimal-integration-step-1--runtime-foundation)과
[Step 2.5 실행 경계 기록](architecture.md#910-step-25--workflow-boundary--structure)에 보존한다.

| 당시 문제와 판단 | 유지할 사실 / 원칙 | 이번 검토에서 구별할 점 |
| --- | --- | --- |
| 함수형 Staffing Approval과 Graph가 같은 순서를 소유 | 중복 Orchestration을 제거하고 기존 Application으로 검증 위임 | Graph 도입이 Domain 정책 재구현이나 CLI 역할 확장을 뜻하지 않음 |
| Phase A 확장이 기존 Staffing CLI까지 실행시킬 위험 | 과거에는 CLI 독립 실행과 내부 State 분리를 위해 Setup Subgraph를 구성 | Setup 제거 후 Step 3에서 같은 Graph의 실행 대상을 구분. 기본값·CLI는 승인까지만 실행하고 분석은 명시적으로 선택 |
| Subgraph 내부 데이터가 부모로 퍼질 위험 | 내부 State / 공개 Output 분리 원칙 유지 | 현재 Staffing 중간 State는 Phase A 소유. 최종 Phase A Output은 Direction Governance 구현 시 정의 |
| 제한된 Phase A를 먼저 구현 | Staffing·Governance·Decision capability와 안전성 테스트 유지 | Organization / Phase A / Phase B 실행 계층을 기준으로 통합. 미래 Graph와 Outcome Schema는 선행 구현하지 않음 |

CLI의 기존 실행 범위를 전체 Graph 구조의 제약으로 고정하던 판단에서, Organization Lifecycle과 Phase별 목적을
주요 실행 경계로 삼는 판단으로 변경했다. Staffing / Approval의 Domain 정책·Human 확인·Ledger 안전성은 유지한다.
현재 통합은 Phase A 전체 기능이나 Phase 간 Handoff 구현의 완료를 뜻하지 않는다.

기능 소유권·Stage 목적을 먼저 정하는 판단, 함수와 Node의 1:1 대응을 피하는 이유, Specialist 반복의 Graph
이관, Decision / Comparison 분리와 Preflight 재검증의 발전 과정은
[설계 판단과 트레이드오프](workflow-responsibility-boundaries.md#5-설계-판단의-발전과-트레이드오프)에 보존한다.
각 결정의 당시 가정·문제·대안·유지 계약·후속 과제를 해당 문서에서 관리한다.

## Next Architecture Review — Step 2.5

기존 질문은 다음처럼 결론과 후속 과제를 구분한다.

1. **Setup 독립성 — 결정:** 별도 Staffing Setup Graph를 제거하고 Phase A에 통합했다.
2. **State / Output — 현재 통합:** Staffing 중간 결과는 Phase A가 소유한다. 최종 Phase A Outcome과 Organization 공개 Output은 아직 미정이다.
3. **Specialist Analysis — Step 3 통합:** Preflight·단일 실행·Comparison·완료를 일반 Node로 두고 반복·실패 분기를 Phase A Edge로 이관했다. 기존 함수형 Orchestrator와 specialist-decisions/ 디렉터리는 제거했다.
4. **중복 Orchestration — 현재 경계:** Graph가 순서·반복·분기를 단독 소유한다. 검증 helper와 단일 Claim / v2 실행 함수만 재사용하고 Governance와 Application의 판단 규칙은 유지한다.
5. **Phase 연결 — 목표 계층 결정 / 구현 미정:** Organization Graph 아래 Phase A / Phase B를 주요 Subgraph로 둔다. 당시에는 Handoff 저장·검증 API를 후속 과제로 남겼다. Step 7.2 이후 기존 Governance 조회 재사용으로 정리했으며 실제 연결은 후속 과제다.
6. **CLI / 폴더 제약 — Step 3 구현:** CLI 호환성만으로 Subgraph를 만들지 않는다. 같은 Graph의 staffing-approval / specialist-decisions 실행 대상 구분으로 현재 CLI 범위를 보존한다.
7. **Stage 계약 — 일부 구현 / 후속 검토:** Step 2에서 Stage 3 / 4 결과·완료 시점을 분리하고 단일 비교의 skipped를 명시했다. Staffing / Approval 결과는 Step 4에서 분리했으며 최종 Phase A Outcome은 후속 과제다.
8. **Preflight 책임 — Step 3 적용:** 단일 Governance 조회와 순수 배치 검증으로 분리했다. 당시 Complete Node를 유지했으나 Step 3.1에서 실행 전 진행 상태 검사와 마지막 실행의 완료 확정으로 통합했다. 실행 시점 Authorization / Claim은 생략하지 않는다.
9. **Node / 배치 구조 — 판단 기준 확정, 배치 미정:** Application 함수당 Node나 Stage당 완료 Node를 강제하지 않는다. stages/ 디렉터리·미래 Node 수·새 Subgraph·재시도/복구 정책은 결정하지 않는다.

Step 3은 승인된 Staffing 단계 결과와 명시적 Specialist 실행 대상에만 후속 분석을 허용한다.
이후 Phase B 설계에서 승인 기록의 복원과 Planning / Execution 적격성 확인을 서로 다른 시점에 두기로 결정했다. 현재 기준은 [Phase A → Phase B Handoff Contract](#4-phase-a--phase-b-handoff-contract)를 따른다.

### Phase A Refactoring Step 3.1 — Specialist 완료 실행 경계 통합

Stage 3의 완료 결과는 마지막 execute-next-specialist 업데이트에서 확정한다. Graph는 실패 시 종료,
미완료 시 다음 Assignment 반복, completed일 때만 Comparison 진입을 담당한다. 별도 완료 Node는 제거했다.
실행 전 요청·커서·수집 수 불일치를 검사해 추가 Authorization을 차단하고, 마지막 성공 후 전체 대상 수와
Decision 수·커서 일치를 확인한다. Stage 3 / 4 Schema와 Preflight 단일 조회·개별 Authorization / Claim은 그대로다.
별도 완료 Stream 이벤트 대신 마지막 Execute 업데이트로 Stage 3 완료를 관찰하며 Stage 4 실패는 완료된
Stage 3을 지우지 않는다. Phase A 전체 완료·해결 방향 승인이나 재시도·복구를 의미하지 않는다.

### Step 6.2 — CEO Synthesis 실행 계약 (Implemented)

```text
executionTarget: ceo-synthesis
  승인 → Preflight → Specialist 반복 → Comparison
    ├─ failed → END (Synthesis 미실행)
    └─ completed / 단일 skipped → run-ceo-synthesis → END
                                  proposed / escalated / failed
```

기존 staffing-approval / specialist-decisions 대상은 각각 기존 종료 지점을 유지한다.
Synthesis Node는 저장 Scope에서 Preflight가 추출한 synthesisAssignments와 기존 공통 Goal / SHA,
Stage 3 Decisions와 Stage 4 결과를 Synthesis Application에 전달한다. Agent·timeout은 Graph 생성 옵션의
synthesis에 두고 State에는 넣지 않는다. Graph는 Stage 진입·종료만 제어하며 출처 검증은 Application이 한다.

synthesisResult는 SynthesisResult Schema를 재사용하고 앞선 Stage 결과를 덮어쓰지 않는다.
새 invoke에서는 synthesisAssignments / synthesisResult도 초기화한다. proposed는 Human 검토용 제안이지
ApprovedDecision·Phase A 완료·Phase B 진입 허가가 아니다. 당시 미구현이던 방향 승인 기록과 동일 프로세스 Resume는 Step 7.2에서 추가했다. Handoff·영속 복구·자동 재시도는 아직 없다.

Application 계약과 SourceReference의 구체적인 범위·한계는
[CEO Synthesis 구현](architecture.md#step-62--ceo-synthesis-application--graph-integration)을 따른다.

### Step 6.2 내부 계약 리팩터링

Graph 실행 대상·Stage 5 진입 / 종료·State 채널은 유지했다. Synthesis Application 내부를 Model / Protocol /
CEO Adapter / Flow / Validation으로 정리했다. 공개 API 이름은 유지하지만 Proposal의 rationale은 목록으로,
tradeoffs는 benefit / cost / reason / sources로 변경했다. 실패 값도 입력·실행·Timeout·JSON·Schema·Reference·
Coverage로 구분한다. Graph fixture와 결과 소비자는 이 Output Schema 변경을 반영해야 한다.
Propose는 쟁점별 처리 위치를 검증하고 Escalation에는 전체 배치 Coverage를 요구하지 않는다.
상세 규칙과 정적 검증 한계는 [Synthesis 구현 계약](architecture.md#sourcereference-검증과-한계)을 따른다.

### Step 7.2 — Human Direction Governance

아래 흐름은 Step 7.2 당시 방향 검토를 설명한다. 현재 방향 단독 검토는 `directionApproval: "direction-only"`에서 제공하며 정상 완료 경로는 [Handoff Contract](#4-phase-a--phase-b-handoff-contract)를 따른다.

```text
run-ceo-synthesis (proposed + 신뢰된 Review 등록)
  → human-direction-review [interrupt]
  → Command({ resume: { reviewId, binding, action, feedback? } })
  → finalize-direction-review
      approved / rejected / denied / failed / confirmation-required → END
      revision-requested → run-ceo-synthesis → 새 Review → interrupt
```

**초기 Step 7.2 설계 이력 (아래 Trust Boundary Simplification에서 변경):**
Review 준비는 Synthesis Node에서 검증 직후 수행한다. 별도 prepare Node에 복사된 proposed State를
전달하면 Application의 실제 검증 출처를 확인할 수 없기 때문이다. Decision·Comparison·Synthesis
Application은 검증 성공 경로에서 객체 식별자와 분리된 원본을 프로세스 내부 일회용 기록으로 연결한다.
Human Governance 대상의 Node만 이 출처를 즉시 소비하여 Ledger에 기록한다. Schema·Digest·State만
통과한 객체나 기존 ceo-synthesis 실행 결과를 복사하여 Review로 등록하는 경로는 허용하지 않는다.

Ledger의 optional directionAnalyses / directionReviews / approvedDecisions는 역사적 기록에
기본값을 추가하거나 읽기 시 저장 형식을 바꾸지 않는다. 분석 기록은 실제 claimed Invocation과 원본
Goal / Snapshot / Assignment에 연결된다. Governance는 이 연결을 확인하며 Synthesis의 Reference /
Coverage·Evidence 검증을 다시 구현하지 않는다.

DirectionReview는 Proposal을 한 번 저장하고 분석 Digest·Scope Version·이전 Review·Revision 번호와
Binding으로 연결한다. 실제 Human Receipt는 Review와 정확한 action / feedback에 묶인 별도 확인 Binding을
사용한다. approve / request-revision / reject 모두 같은 신뢰된 Confirmation 경계를 거친다.
Human 대기는 Ledger Lock 밖에서 수행하며 이후 최신 정책·Repository를 다시 검증한다.
결과는 directionGovernanceResult에 기록하고 승인된 경우에만 ApprovedDecision을 발급한다.
ApprovedDecision은 Review / Binding / 실제 승인 Record를 참조하며 getApprovedDecision()으로
Proposal·Goal·Repository Snapshot·Human 승인 근거를 복원한다. 이 조회는 과거 Record Integrity만 검사한다. 최신 Policy / Repository / Delegation에 대한 Current Eligibility는 Review 등록·확정, Scope 조회·Authorization 경로에서 계속 검증한다. Task 실행 권한이나 Phase B Handoff 허가는 아니다.

Revision은 기존 분석과 이전 Proposal·기록된 Feedback만 SynthesisContext.revision에 추가한다.
최대 두 번이며 새 Review ID / Binding을 발급한다. Specialist·Comparison·Authorization / Claim을
재실행하지 않는다. 새로운 조사나 Goal 변경이 필요하면 CEO는 Escalation해야 하며 자동 재분석 경로는 없다.
정적 검증은 Feedback에 대한 답변의 의미적 충분성을 증명하지 않는다.

PhaseAState에는 directionReview / directionAction / directionGovernanceResult만 추가했다.
실제 HumanConfirmation 객체와 Agent·Callback은 State / Resume에 넣지 않는다.
interrupt Node는 부작용 없이 중단하고 Resume 시 처음부터 다시 실행된다. Finalize는 별도 Node이며
승인 중복 발급을 Ledger Transaction에서 차단한다. 자동 Retry / Replay는 설치하지 않는다.

#### 동일 프로세스 실행 예시

```ts
const graph = createPhaseAGraph({
  directionApproval: "direction-only",
  confirmDirection: (request) =>
    confirmHumanAction(request.binding, JSON.stringify(request)),
});
const config = { configurable: { thread_id: "direction-review-1" } };
await graph.invoke({ goal, repositoryPath }, config);
const snapshot = await graph.getState(config);
const review = snapshot.values.directionReview;
await graph.invoke(new Command({
  resume: { reviewId: review.id, binding: review.binding, action: "approve" },
}), config);
```

Command는 @langchain/langgraph, confirmHumanAction은 infrastructure/terminal 공개 API다.
같은 Graph 인스턴스와 Thread ID를 사용한다. MemorySaver는 해당 인스턴스의 메모리에만 있으며 프로세스
재시작·전원 장애·저장 직후 실패의 exactly-once 복구를 지원하지 않는다. Resume 값은 인증이 아니며,
confirmDirection 콜백이 없으면 실제 확정 없이 confirmation-required로 종료한다.
Resume 자체가 없으면 interrupt 승인 대기를 유지한다. 새 입력 invoke는 Resume가 아닌 새 실행이다.
새 실행에서는 이전 Review / Action / 결과를 초기화한다. 기존 Staffing CLI에는 새로운 명령을 추가하지 않았다.

검증 범위는 실제 Git·signed Ledger·일회용 Receipt와 mock TTY / Codex transport를 사용하는 통합
테스트다. 실제 Codex·Human 전체 E2E와 Phase B 진입은 후속 Phase A Checkpoint의 검증 대상이다.

### Step 7.2 내부 책임 리팩터링 — 책임과 현재 경로

Direction Review의 단일 flow.ts는 다음 책임으로 분리했다. 공개 Governance 함수 이름과 결과 Schema는 유지한다.

- records/analysis/analysis-provenance.ts: 실제 검증 결과의 일회용 증거를 소비하여 claimed Invocation / Decision / Comparison 기록을 연결한다.
- approval/direction-review/flow/review-management.ts: 검증된 Synthesis와 기존 분석을 연결하고 Review Binding·Revision 등록·현재 Review 조회를 관리한다.
- approval/direction-review/flow/direction-approval.ts: pending Action과 Confirmation Binding을 확인하고 Human 승인·수정 요청·거부를 Transaction에서 확정한다.
- approval/direction-review/flow/approved-decision.ts: 과거 인간 승인 기록과 원본 분석·Proposal을 조회한다.
- 당시 shared/resolve-context.ts에 있던 조회·복원은 현재 approval/direction-review/flow/resolve-review-context.ts, Scope·Review Binding 및 Revision 무결성 검증은 approval/direction-review/flow/validate-review-record.ts로 분리했다.
- Direction Review의 승인 기록·Action·Review 스키마는 `approval/direction-review/model/`에, 기능 출력 계약은 `data-flow/output.ts`에 둔다. Model 간 의존성은 action → review → result 순서로 구성하며 공개 Export·Schema 의미와 Flow 실행 순서는 유지한다.

getApprovedDecision()은 signed Ledger와 발급 당시 Policy / Delegation / Scope 및 Review·실제 Human Record의 연결을 검증한다.
이후 정책 갱신·위임 교체·Repository 변경만으로 과거 기록 조회를 막지 않는다. 반면 getDirectionReview()는
진행 중인 Workflow / Revision 입력용이므로 기존 최신 적격성 검증을 유지한다. prepareDirectionConfirmation() /
finalizeDirectionReview()와 getApprovedStaffingScope() / Authorization도 최신 검증을 생략하지 않는다.
읽을 수 있는 승인 기록이 있다는 사실은 현재 후속 실행 허가가 아니다. Phase B Handoff는 여전히 미구현이다.

Graph는 Human Governance 실행 대상에서만 구체적인 Provenance 기록 함수를 Node에 제공한다.
Node의 Boolean 기록 옵션은 제거했으며 Synthesis Node는 원본 / Revision Context 선택, Application 실행,
Review 등록 순서로 읽힌다. Revision Context 조회는 내부 보조 함수로 분리하되 등록은 같은 Node에서
직렬화 전에 수행한다. 새 Node / Subgraph / Registry는 추가하지 않았고 Interrupt / Resume Edge는 유지한다.

### Step 7.2 — Trust Boundary Simplification

**현재 기준:** 동일 프로세스의 Phase A Graph와 Application 실행 코드를 신뢰한다. 실제 외부 입력은
Goal / Repository와 Resume의 Human Action이다. 새 invoke는 START에서 과거 Stage 결과를 초기화하고
Application을 순서대로 실행한다. Resume는 action / reviewId / binding / feedback만 검사하며 Proposal
또는 State 교체를 받지 않는다. Graph의 updateState·내부 Node 호출·내부 모듈 import는 신뢰된 운영 코드의
기능이며 외부 입력 인터페이스로 노출하지 않는다. 이 전제를 임의 프로세스 코드 실행 방어로 확대하지 않는다.

이 모델에서 세 Application의 WeakMap 결과 증거와 recordDirectionDecision / recordDirectionComparison은
제거했다. 기존 Evidence·Reference·Synthesis Schema / SourceReference / Coverage 검증은 그대로다.
공개 registerDirectionReview API가 허용했던 직접 등록 경로는 닫았다. 내부 writer는 Synthesis Node 한 곳에서
실제 runSynthesis()의 proposed 결과를 받은 직후 호출한다. Governance는 분석의 타당성을 다시 증명하지 않고
현재 Scope와 원본 Goal / Snapshot / Assignment 연결·Revision 동일 분석·Review Binding을 검증한다.

```text
Decision + Evidence 검증 → Comparison + Reference 검증 → Synthesis + Output 검증
  → 최초 Review {원본 Context, Proposal, Binding} → Human Confirmation → 승인/수정/거부 기록
  → Revision: 최초 Context + 이전 Proposal / 실제 Feedback → Synthesis → 새 Review / Binding
```

Context는 최초 Review에 한 번 저장한다. Revision은 previousReviewId로 같은 Context를 재사용한다.
새 실행은 directionAnalyses를 쓰지 않는다. 과거 directionAnalyses / context 없는 Review는 기존 경로로
조회하고 승인할 수 있으며 읽기 시 삭제·마이그레이션하지 않는다. 새 Context는 기존 Review Binding과
analysisDigest에 포함된다. ApprovedDecision은 계속 Review / 실제 Human 기록을 참조한다.
기록 무결성과 현재 적격성의 분리, Confirmation 일회성·Action Binding, 중복 승인 차단은 유지한다.

이는 내부 raw writer를 악성 동일 프로세스 코드로부터 격리하는 보안 장치가 아니다. 내부 writer의 유일한
cross-module 호출을 공개 barrel 규칙의 좁은 예외로 기록했다. 외부 State 복원·임의 Node 실행을 입력으로
허용하는 모델은 현재 지원하지 않는다. 영속 복구·Phase B Handoff는 여전히 별도 범위다.
