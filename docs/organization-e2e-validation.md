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
