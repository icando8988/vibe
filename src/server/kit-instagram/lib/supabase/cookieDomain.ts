// 인스타 키트 v1.11 이식: 원본은 *.buylife.xyz 프로그램끼리 로그인 쿠키를 나누려고 도메인을 지정했다.
// 사이트에서는 사이트 로그인 쿠키를 그대로 쓰므로 도메인을 지정하지 않는다(사이트 createSupabaseServerClient와 같음).
export function cookieDomainForHost(_host?: string | null): string | undefined {
  return undefined;
}
