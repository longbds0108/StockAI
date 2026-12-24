import { notFound } from "next/navigation";
import { AppError } from "@stockai/shared";

/** Turns a NOT_FOUND from a service (including another store's record) into the 404 page. */
export async function orNotFound<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  }
}
