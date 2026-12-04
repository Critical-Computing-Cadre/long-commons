import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, type UploadFile, type UploadSummary } from "../api.ts";
import { canRunJobs, useSession } from "../components/Session.tsx";
import { Notice, Title } from "../components/Shell.tsx";
import { filesFromPicker, filesFromZip } from "../zip.ts";

/** A lab's uploads, newest first, with each plan's and sweep's version, or that it has problems. */
export function UploadsTable({ uploads }: { uploads: UploadSummary[] }) {
  if (uploads.length === 0) return <Notice>No plans uploaded yet.</Notice>;
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="border-b border-slate-300 text-left text-slate-600">
          <th className="py-2">Upload</th>
          <th>By</th>
          <th>When</th>
          <th>Plans and sweeps</th>
        </tr>
      </thead>
      <tbody>
        {uploads.map((upload) => (
          <tr key={upload.id} className="border-b border-slate-200 align-top">
            <td className="py-1">
              <Link
                to="/plans/$upload"
                params={{ upload: upload.id }}
                className="text-primary underline"
              >
                {upload.name}
              </Link>
            </td>
            <td>{upload.by}</td>
            <td>{upload.createdAt.slice(0, 16).replace("T", " ")}</td>
            <td>
              <ul>
                {upload.checked.map((each) => (
                  <li key={each.path}>
                    <span className="font-mono">{each.path}</span>{" "}
                    {each.problems.length > 0 ? (
                      <span className="text-red-800">has problems</span>
                    ) : (
                      <span className="font-mono text-slate-600">{each.version}</span>
                    )}
                  </li>
                ))}
                {upload.checked.length === 0 && <li className="text-slate-600">no plans</li>}
              </ul>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The name an upload is given: the folder's, or the zip's. */
const nameOf = (files: UploadFile[], fallback: string) => {
  const tops = new Set(files.map((file) => file.path.split("/")[0]));
  const only = [...tops][0];
  return tops.size === 1 && files.every((file) => file.path.includes("/")) && only
    ? only
    : fallback;
};

/** Picking a plan folder or a zip of one, and sending it. */
function UploadForm() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: ({ name, files }: { name: string; files: UploadFile[] }) =>
      api.sendUpload(name, files),
    onSuccess: async (upload) => {
      await client.invalidateQueries({ queryKey: ["uploads"] });
      await navigate({ to: "/plans/$upload", params: { upload: upload.id } });
    },
    onError: (error) => setProblem(error.message),
  });
  const read = async (work: () => Promise<{ name: string; files: UploadFile[] }>) => {
    setProblem(null);
    try {
      send.mutate(await work());
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <section className="mb-6 rounded border border-slate-200 bg-white p-4 text-sm">
      <h2 className="mb-2 font-medium">Upload a plan folder</h2>
      <p className="mb-3 text-slate-600">
        The plan, and every file it points to. An upload is kept as it is: to change a plan, edit it
        on your computer and upload it again.
      </p>
      <div className="flex flex-wrap gap-6">
        <label>
          A folder
          <input
            type="file"
            multiple
            {...{ webkitdirectory: "" }}
            className="mt-1 block"
            onChange={(event) => {
              const list = event.target.files;
              if (list && list.length > 0) {
                void read(async () => {
                  const files = await filesFromPicker(list);
                  return { name: nameOf(files, "upload"), files };
                });
              }
            }}
          />
        </label>
        <label>
          Or a zip
          <input
            type="file"
            accept=".zip,application/zip"
            className="mt-1 block"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) {
                void read(async () => {
                  const files = filesFromZip(new Uint8Array(await file.arrayBuffer()));
                  return { name: nameOf(files, file.name.replace(/\.zip$/i, "")), files };
                });
              }
            }}
          />
        </label>
      </div>
      {send.isPending && <p className="mt-3">Checking the plans...</p>}
      {problem && (
        <p role="alert" className="mt-3 text-red-800">
          {problem}
        </p>
      )}
    </section>
  );
}

export function UploadsPage() {
  const session = useSession();
  const uploads = useQuery({ queryKey: ["uploads"], queryFn: api.uploads });
  return (
    <>
      <Title about="Plan folders uploaded to this lab. Each is checked as validate checks it, and kept as it was sent.">
        Plans
      </Title>
      {canRunJobs(session) && <UploadForm />}
      {uploads.isPending && <Notice>Reading the uploads...</Notice>}
      {uploads.isError && <Notice>The uploads couldn't be read: {uploads.error.message}</Notice>}
      {uploads.data && <UploadsTable uploads={uploads.data} />}
    </>
  );
}
