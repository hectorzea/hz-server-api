import {
  HttpException,
  HttpStatus,
  Injectable,
  OnModuleInit
} from "@nestjs/common";
import { Logger } from "@nestjs/common";
import { promises as fs } from "fs";
import * as path from "path";
import { ExtractorService } from "../extractor/extractor.service"; // Importa el servicio del otro módulo
import { GoogleGenAI } from "@google/genai";
import { JobOffer } from "./interfaces/job-offer.interface";
import { parseRawTextToJson } from "src/shared/utils/index";

@Injectable()
export class JobOfferAiService implements OnModuleInit {
  private readonly logger = new Logger(JobOfferAiService.name);
  private promptTemplate!: string;
  private cvTemplate!: string;
  constructor(private readonly extractorService: ExtractorService) {}

  async onModuleInit() {
    try {
      const filePath = path.resolve(
        process.cwd(),
        "src/modules/job-offer-ai/data/ai_job_analyzer_prompt.txt"
      );
      const filePathCV = path.resolve(
        process.cwd(),
        "src/modules/job-offer-ai/data/my_cv.txt"
      );
      this.promptTemplate = await fs.readFile(filePath, "utf8");
      this.cvTemplate = await fs.readFile(filePathCV, "utf8");
      this.logger.log("Templates loaded successfully.");
    } catch (error) {
      throw new Error("No se pudo cargar la plantilla de IA.", {
        cause: error
      });
    }
  }

  async processJobPosting(linkedinJobUrl: string): Promise<JobOffer> {
    if (!this.promptTemplate) {
      throw new Error("La plantilla de IA no ha sido cargada.");
    }

    const jobRawHtml =
      await this.extractorService.extractJobContent(linkedinJobUrl);

    let promptFinal = this.promptTemplate.replace(
      "{my_cv_data_placeholder}",
      this.cvTemplate
    );
    promptFinal = promptFinal.replace("{job_raw_html_placeholder}", jobRawHtml);

    const aiResponse = await this.callAiApi(promptFinal, linkedinJobUrl);

    return aiResponse;
  }

  private async callAiApi(
    prompt: string,
    linkedinJobUrl: string
  ): Promise<JobOffer> {
    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GOOGLE_AI_API_KEY
      });
      this.logger.log({
        message: "Calling AI API",
        jobUrl: linkedinJobUrl,
        model: "gemini-3-flash-preview"
      });
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt
      });
      const jobDetails = parseRawTextToJson<JobOffer>(response.text || "");
      jobDetails.jobLink = linkedinJobUrl;
      return jobDetails;
    } catch (error) {
      throw new HttpException(
        {
          status: HttpStatus.FORBIDDEN,
          error: "Error on calling the AI API"
        },
        HttpStatus.FORBIDDEN,
        {
          cause: error
        }
      );
    }
  }
}
