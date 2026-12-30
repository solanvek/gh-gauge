export const emptyRepo = { full_name: "a/b", open_issues_count: 0 };

export function requestUrl(input: RequestInfo | URL) {
  return new URL(input instanceof Request ? input.url : input);
}

export function page(nodes: object[], endCursor: string | null = null) {
  return { nodes, pageInfo: { hasNextPage: endCursor !== null, endCursor } };
}

export function graphql(repository: object) {
  return Response.json({ data: { repository } });
}
