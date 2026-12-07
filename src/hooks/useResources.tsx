import { useResolvedLanguage } from "@/hooks/queries";
import { useQuery } from "@tanstack/react-query";
import fiResources from "@/locales/resources/fi.json";
import svResources from "@/locales/resources/sv.json";
import { Resources, ResourcesSchema } from "@/types/data/resources";
import { ZodError } from "zod";

type Lang = "fi" | "sv";

const getOptions = (lang: Lang) => {
  return {
    filename: `resources_${lang}.json`,
    url: `https://raw.githubusercontent.com/TheGreenBureau/curia-resources/main/resources/${lang}.json`,
    local: lang === "sv" ? svResources : fiResources,
  };
};

const logResourceError = (error: unknown) => {
  if (error instanceof ZodError) {
    console.error(error.message);
  } else {
    console.error(error);
  }
};

const fetchResources = async (lang: Lang): Promise<Resources> => {
  const options = getOptions(lang);

  // Sovelluksen mukana toimitettu aineisto toimii viimeisenä varavaihtoehtona.
  let resources = ResourcesSchema.parse(options.local);

  try {
    const response = await fetch(options.url);

    if (!response.ok) {
      throw new Error(
        `Resurssien lataus epäonnistui: ${response.status} ${response.statusText}`,
      );
    }

    resources = ResourcesSchema.parse(await response.json());

    await window.api.saveDataFile({
      data: JSON.stringify(resources),
      filename: options.filename,
    });
  } catch (remoteError: unknown) {
    logResourceError(remoteError);

    try {
      // Jos verkkolataus epäonnistuu, kokeillaan aiemmin tallennettua aineistoa.
      resources = ResourcesSchema.parse(
        await window.api.loadDataFile({
          filename: options.filename,
        }),
      );
    } catch (cachedError: unknown) {
      // Jos tallennettua aineistoakaan ei löydy, käytetään local-muuttujaan
      // jo alustettua sovelluksen mukana toimitettua aineistoa.
      logResourceError(cachedError);
    }
  }

  return resources;
};

export function useResources() {
  const lang = useResolvedLanguage();

  return useQuery({
    queryKey: ["resources", lang],
    queryFn: async () => fetchResources(lang),
    staleTime: Infinity,
  });
}