# Organization E2E Validation

## 검증 결과

| 구분 | 결과 |
| --- | --- |
| Organization Graph와 CLI | 구현. 기존 Phase A·B를 같은 Thread에서 진행하며 두 Human Review 이후 Outcome을 반환한다. |
| 자동화 통합 검증 | Agent 및 터미널 I/O는 테스트 대역을 사용했다. Governance Ledger, 일회용 Receipt 검증, 저장소와 Git 반영은 실제 구현을 사용했다. |
| 실제 Human + Codex | 미검증. Codex CLI 0.169.1의 설치는 확인했다. 실제 사용자의 정책·방향·수용 확인을 포함한 세션은 수행하지 않았다. |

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

1. 대화형 터미널에서 Codex가 설치되어 있고 해당 계정으로 명령을 실행할 수 있는지 확인한다.
2. 임시 Git 저장소를 만들고 대상 파일만 최초 Commit에 넣는다. 정책 JSON은 대상 저장소 밖에 둔다.
   Write 및 Push를 검증하는 경우 별도의 로컬 bare Remote와 추적 브랜치를 설정한다.
3. 아래 예시의 `repositoryRoot`에 임시 저장소 절대 경로를 지정한다. 위임 만료 시각은 실제 실행 시점 기준으로
   유효한 미래 시각을 넣는다. Write 시나리오에는 변경 대상만 `writePaths`에 추가하고 `workerMode`를
   `codex-worktree`로 지정한 뒤, 표시되는 Worktree 권한 범위를 검토한다.
4. 터미널에서 정책 세 가지를 설정하고 각 확인 요청을 실제로 확인한다.

```sh
pnpm dev governance setup /tmp/organization-staffing.json
pnpm dev governance delegate /path/to/test-repository /tmp/organization-delegation.json
pnpm dev governance setup-execution /path/to/test-repository /tmp/organization-execution.json
```

Staffing Policy 예시

```json
{
  "repositoryRoot": "/path/to/test-repository",
  "phase": "phase-a",
  "availableSpecialists": [{
    "id": "documentation",
    "role": "Documentation",
    "objective": "Analyze documentation against the human goal",
    "authority": { "repositoryAccess": "read", "shellExecution": false }
  }],
  "contextAccessPolicy": { "allowedScopes": [{ "kind": "file", "path": "README.md" }] },
  "limits": {
    "maxFilesPerRequest": 2, "maxTotalFiles": 4, "maxFileBytes": 8192,
    "maxContextBytes": 32768, "maxFileTreeEntries": 30
  },
  "maxAgentInvocations": 4,
  "analysis": { "maxTotalAnalysisInvocations": 4, "maxRefinementRounds": 2 }
}
```

HumanDelegation 예시

```json
{
  "allowedSpecialistIds": ["documentation"],
  "delegatedContextScopes": [{ "kind": "file", "path": "README.md" }],
  "maxAgentInvocations": 4,
  "expiresAt": "2027-01-01T00:00:00.000Z"
}
```

Read-only Execution System Policy 예시

```json
{
  "readPaths": ["README.md"],
  "writePaths": [],
  "shellCommands": ["git diff --check"],
  "budget": { "maxExecutions": 8, "maxTimeoutMs": 120000 },
  "maxDelegationDurationMs": 3600000
}
```

5. 다음 명령으로 Read-only 실행을 시작한다. 실제 Write 실행은 같은 절차에서 변경을 요구하는 Goal과
   해당 파일을 수정할 수 있는 정책을 사용한다. 반영을 검증할 때만 `--deliver`를 추가한다.

```sh
pnpm dev organization --repo /path/to/test-repository \
  --goal "README의 설치 절차에 빠진 요구 사항이 있는지 분석하고 근거를 제시한다" \
  --constraint "파일을 수정하지 않는다" --share-path README.md
```

6. Phase A의 해결 방향과 실행 위임을 읽고 판단한다. 승인할 경우 터미널의 일회용 확인을 직접 입력한다.
   Phase B 종료 후 Executive Report 및 변경 Patch를 확인하고 Accept·Reject·Defer 중 하나를 선택한다.
   Delivery를 요청했다면 Apply·Commit·Push 각각을 확인하고 임시 저장소와 Remote의 HEAD를 확인한다.
7. Outcome, Executive Report, 단계 시간, Human 대기, 실제 Review의 근거 및 미해결 사항을 기록한다.
   자동화 결과와 분리해 모델 판단의 적절성, 실행 안정성, 목표의 실질적 달성 여부를 평가한다.

## Organizational Architecture Audit 입력

실제 정책·위임이 Agent가 판단하기에 충분한지, 승인 대기를 제외한 Phase별 지연의 원인이 무엇인지,
미확보 기록과 권한 차단이 보고서에 명료하게 나타나는지를 검토한다. 추가 계측이 필요하면
Reservation, Claim, 실제 모델 호출 및 승인 대기를 각각 분리해 비교한다.
