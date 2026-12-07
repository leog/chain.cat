import { server } from "@/lib/server";

const handle = (req: Request) => server().handle(req);

export { handle as GET, handle as POST };
