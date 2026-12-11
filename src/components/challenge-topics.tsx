/**
 * 준비 중인 콘텐츠 주제(텐트 사진 + 01~03). 홈 하단에 있던 구역을 글자 그대로 옮겼다(주인님 지시 2026-12-11, Codex-master msg_23c754ed754b).
 * 도전 이야기(/about)의 '출발 계획' 바로 아래에 둔다. 그 페이지 자신으로 가던 '현재 도전 소개 보기' 링크는 뺐다.
 */
const preparationSteps = [
  { number: '01', title: '도전을 시작하는 이유', description: '자전거 세계일주를 계획하는 목적과 이야기를 준비합니다. 실제 완료한 여정이나 인증 기록을 뜻하지 않습니다.' },
  { number: '02', title: '출발 전 준비와 여정 계획', description: '어떤 준비를 하고 무엇을 기록할지 소개할 예정입니다. 확인된 자료와 공개 동의를 갖춘 뒤 안내합니다.' },
  { number: '03', title: '기록을 책으로 나누는 이유', description: '길 위에서 남길 기록과 출판의 방향을 이야기할 예정입니다. 책 정보와 출간 일정은 아직 준비 중입니다.' },
];

export function ChallengeTopics() {
  return (
    <section className="ds-about-topics" aria-labelledby="process-title">
      <p className="ds-eyebrow">준비 중인 콘텐츠 주제</p>
      <h2 id="process-title">이런 이야기를 나누려 합니다.</h2>
      <p className="ds-section-intro">아래는 콘텐츠 기획 주제입니다. 이미 발행된 기사나 실제 준비 실적으로 표시하지 않습니다.</p>
      <figure className="ds-photo-prep">
        <picture>
          <source srcSet="/images/home/home-prep-tent.webp" type="image/webp" />
          <img src="/images/home/home-prep-tent.jpg" alt="숲속 풀밭에 세운 빨간 1인용 텐트와 그 옆에 세워 둔 자전거" width={1200} height={900} loading="lazy" decoding="async" />
        </picture>
      </figure>
      <ol className="ds-steps">
        {preparationSteps.map((step) => <li key={step.number}><span className="ds-step-number" aria-hidden="true">{step.number}</span><h3>{step.title}</h3><p>{step.description}</p></li>)}
      </ol>
    </section>
  );
}
