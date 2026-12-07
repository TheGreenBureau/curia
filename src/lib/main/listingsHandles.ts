import { Listing, ListingSchema } from "@/types/data/listing";
import writeFileAtomic from "write-file-atomic";
import { LISTINGS_EXT, RECENT } from "./paths";
import path from "path";
import fs from "fs/promises";
import { selectFile, selectSaveLocation } from "./files";
import { attachHandles } from "./ipc";
import { ListingsAPI } from "@/types/config/api";
import { getConfig } from "./configHandles";
import { produce } from "immer";
import { parseCSV } from "../csv";

const listingPath = async (id: string) => {
  const { listingsDir } = await getConfig();

  return path.join(listingsDir, `${id}${LISTINGS_EXT}`);
};

const getAllListingFiles = async () => {
  const { listingsDir } = await getConfig();

  const allFiles = await fs.readdir(listingsDir);
  const files = allFiles.filter(
    (file) => path.extname(file).toLowerCase() === LISTINGS_EXT,
  );

  return files;
};

export const createListingsDir = async () => {
  const { listingsDir } = await getConfig();

  await fs.mkdir(listingsDir, { recursive: true });
};

const writeToFile = async (listing: Listing): Promise<Listing> => {
  const content = JSON.stringify(listing);

  await writeFileAtomic(await listingPath(listing.id), content, "utf8");

  return listing;
};

const readFromFile = async (id: string): Promise<Listing> => {
  const fileContent = await fs.readFile(await listingPath(id), {
    encoding: "utf8",
  });

  const data = JSON.parse(fileContent);

  return ListingSchema.parse(data);
};

const deleteFile = async (listingId: string): Promise<string> => {
  await fs.rm(await listingPath(listingId));

  return listingId;
};

const listRecent = async (): Promise<Listing[]> => {
  try {
    const recentRaw = await fs.readFile(RECENT, { encoding: "utf8" });
    const data = JSON.parse(recentRaw);

    return ListingSchema.array().parse(data);
  } catch (error: unknown) {
    console.error("Viimeksi käytettyjen listausten lukeminen epäonnistui", error);

    await writeFileAtomic(RECENT, "[]");

    return [];
  }
};

const addToRecents = async (listing: Listing): Promise<void> => {
  const recent = await listRecent();

  let filtered = recent.filter(
    (recentListing) => recentListing.id !== listing.id,
  );

  filtered.unshift(listing);

  if (filtered.length > 5) {
    filtered = filtered.slice(0, 5);
  }

  await writeFileAtomic(RECENT, JSON.stringify(filtered));
};

/**
 * Viimeksi käytettyjen listausten päivittäminen on toissijainen toiminto.
 * Sen epäonnistuminen ei saa estää listauksen luomista, avaamista tai tuontia.
 */
const addToRecentsSafely = async (listing: Listing): Promise<void> => {
  try {
    await addToRecents(listing);
  } catch (error: unknown) {
    console.error(
      "Listauksen lisääminen viimeksi käytettyihin epäonnistui",
      error,
    );
  }
};

const removeFromRecents = async (
  listing: Listing | string,
): Promise<void> => {
  const recent = await listRecent();

  const listingId =
    typeof listing === "string" ? listing : listing.id;

  const filtered = recent.filter(
    (recentListing) => recentListing.id !== listingId,
  );

  await writeFileAtomic(RECENT, JSON.stringify(filtered));
};

export const clearRecents = async (): Promise<void> => {
  await writeFileAtomic(RECENT, "[]");
};

const filesAsListings = async (
  files: string[],
): Promise<Listing[]> => {
  const listings: Listing[] = [];
  const { listingsDir } = await getConfig();

  for (const file of files) {
    try {
      const content = await fs.readFile(
        path.join(listingsDir, file),
        {
          encoding: "utf8",
        },
      );

      const data = JSON.parse(content);

      listings.push(ListingSchema.parse(data));
    } catch (error: unknown) {
      console.error(
        `Listaustiedoston lukeminen epäonnistui: ${file}`,
        error,
      );
    }
  }

  return listings;
};

const importCSV = async (): Promise<string> => {
  const filePath = await selectFile("csv");

  if (!filePath) {
    throw new Error("Import cancelled.");
  }

  if (path.extname(filePath).toLowerCase() !== ".csv") {
    throw new Error("Wrong file type.");
  }

  return await fs.readFile(filePath, { encoding: "utf8" });
};

const importListing = async (): Promise<Listing> => {
  const filePath = await selectFile("jtl");

  if (!filePath) {
    throw new Error("Import cancelled");
  }

  if (path.extname(filePath).toLowerCase() !== LISTINGS_EXT) {
    throw new Error("Wrong file type");
  }

  const rawData = await fs.readFile(filePath, {
    encoding: "utf8",
  });

  const dataUntyped = JSON.parse(rawData);
  const data = ListingSchema.parse(dataUntyped);

  await writeToFile(data);
  await addToRecentsSafely(data);

  return data;
};

const listingsHandles: ListingsAPI = {
  createListing: async (listing: Listing) => {
    await writeToFile(listing);
    await addToRecentsSafely(listing);

    return listing;
  },

  openListing: async (id: string) => {
    const result = await readFromFile(id);

    await addToRecentsSafely(result);

    return result;
  },

  updateListing: async (listing: Listing) => {
    await writeToFile(listing);

    return listing;
  },

  deleteListings: async (listings: string[]) => {
    const deleted: string[] = [];
    const errors: string[] = [];

    for (const listingId of listings) {
      try {
        await deleteFile(listingId);
        deleted.push(listingId);
      } catch (error: unknown) {
        console.error(
          `Listauksen poistaminen epäonnistui: ${listingId}`,
          error,
        );

        errors.push(listingId);
      }

      try {
        await removeFromRecents(listingId);
      } catch (error: unknown) {
        console.error(
          `Listauksen poistaminen viimeksi käytetyistä epäonnistui: ${listingId}`,
          error,
        );
      }
    }

    return { deleted, errors };
  },

  importListing,

  exportListing: async (
    listing: Listing,
  ): Promise<Listing> => {
    const filePath = await selectSaveLocation(
      `${listing.id}${LISTINGS_EXT}`,
    );

    if (!filePath) {
      throw new Error("Export cancelled");
    }

    const rawData = JSON.stringify(listing);

    await writeFileAtomic(filePath, rawData, "utf8");

    return listing;
  },

  listings: async () => {
    const files = await getAllListingFiles();

    return await filesAsListings(files);
  },

  clearRecents,
  recents: listRecent,

  openCSV: async ({ type, currentListing }) => {
    const { defaults } = await getConfig();

    const csv = await importCSV();
    const parseResult = parseCSV(
      csv,
      type,
      defaults,
      currentListing,
    );

    const updatedListing = produce(
      currentListing,
      (draft) => {
        draft.cases = parseResult.cases;
      },
    );

    await writeToFile(updatedListing);

    return {
      listing: updatedListing,
      errors: parseResult.errors,
    };
  },
};

export function attachListingsHandles() {
  attachHandles(listingsHandles);
}