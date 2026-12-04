import type { VisibleProfile } from "../lib/content/challenger-profile";

/**
 * HOME-05 도전자 소개 블록(Design HOME-A-ABOUT-PROTO-20261123 §4 마크업).
 * 승인 0건이면 아무것도 그리지 않는다 — 호출부가 "소개 자료를 준비 중입니다" 안내를 유지한다.
 * 스타일(.ds-profile·.ds-career 등)은 화면 연결 작업에서 design.css에 추가한다.
 */
export function ChallengerProfile({ profile }: { profile: VisibleProfile }) {
  if (profile.state === "none") return null;
  const { photo, name, alias, quote, intro, career } = profile;
  return (
    <section className="ds-profile" aria-labelledby="profile-heading">
      <h2 id="profile-heading" className="ds-visually-hidden">도전자</h2>
      {photo ? (
        <figure className="ds-profile-photo">
          {/* eslint-disable-next-line @next/next/no-img-element -- 정적 공개 사진. 기존 홈·로그인 화면과 같은 방식 */}
          <img src={photo.src} alt={photo.alt} width={photo.width} height={photo.height} decoding="async" />
          {photo.credit ? <figcaption>{photo.credit}</figcaption> : null}
        </figure>
      ) : null}
      <div className="ds-profile-body">
        {name ? (
          <p className="ds-profile-name">
            {name}
            {alias ? <> <span className="ds-profile-alias">({alias})</span></> : null}
          </p>
        ) : null}
        {quote ? <blockquote className="ds-profile-quote"><p>{quote}</p></blockquote> : null}
        {intro ? <p className="ds-profile-intro">{intro}</p> : null}
        {career.length > 0 ? (
          <>
            <h3 id="career" className="ds-career-title">달려온 길</h3>
            <ul className="ds-career" aria-labelledby="career">
              {career.map((c) => (
                <li key={`${c.count}-${c.label}`}>
                  <strong>{c.count}</strong> <span>{c.label}</span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </section>
  );
}
