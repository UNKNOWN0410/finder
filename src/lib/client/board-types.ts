export interface BoardNode {
  id: string;
  sourceId: string;
  url: string;
  title: string;
  lens: string;
  trustScore: number;
  publishedAt: string | null;
  x: number;
  y: number;
  cluster: string;
  tags: string[];
}

export interface BoardLink {
  from: string;
  to: string;
  label?: string;
}

export interface BoardState {
  version: 1;
  nodes: BoardNode[];
  links: BoardLink[];
  tags: string[];
  updatedAt: string;
}

export interface BoardAccess {
  id: string;
  name: string;
  role: "owner" | "editor" | "viewer";
  ownerId: string | null;
  state: BoardState;
  updatedAt: string;
}
