(() => {
  const log = (window.__apiLog || []).filter(x => /checkexcludes|AddEvent/.test(x.url));
  const out = log.map(x => {
    let j = null;
    try { j = JSON.parse(x.res); } catch {}
    const members = j?.lottery?.members || [];
    return {
      url: x.url,
      status: x.status,
      topKeys: j ? Object.keys(j) : null,
      topPossibleExcludes: j ? j.possibleExcludes : null,
      members: members.map(m => ({ name: m.name, possibleExcludes: m.possibleExcludes, excludes: m.excludes })),
      hasError: j?.lottery?.hasError,
      errorExcludes: j?.lottery?.errorExcludes,
      excludesType: j?.lottery?.type ?? j?.lottery?.excludesType,
      resLen: (x.res || '').length
    };
  });
  return JSON.stringify(out, null, 2);
})()
