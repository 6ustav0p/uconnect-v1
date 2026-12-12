import mongoose, { Document, Schema } from "mongoose";
import { randomUUID } from "crypto";

export const USABILITY_USER_PROFILES = [
  "Aspirante",
  "Estudiante activo",
  "Egresado",
  "Docente/Administrativo",
  "Externo",
] as const;

export type UsabilityUserProfile = (typeof USABILITY_USER_PROFILES)[number];

export const USABILITY_CAMPUSES = [
  "Montería",
  "Lorica",
  "Sahagún",
  "Berástegui",
  "Montelíbano",
  "Otro",
] as const;

export type UsabilityCampus = (typeof USABILITY_CAMPUSES)[number];

export interface IUsabilitySurvey extends Document {
  id: string;
  session_id?: string | null;
  user_profile: UsabilityUserProfile;
  campus?: UsabilityCampus | null;
  q1_suitability: number;
  q2_learnability: number;
  q3_operability: number;
  q4_error_protection: number;
  q5_interface_accessibility: number;
  comments?: string | null;
  created_at: Date;
}

const UsabilitySurveySchema = new Schema<IUsabilitySurvey>(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      index: true,
      default: () => randomUUID(),
    },
    session_id: {
      type: String,
      default: null,
      trim: true,
      maxlength: 128,
      index: true,
    },
    user_profile: {
      type: String,
      enum: USABILITY_USER_PROFILES,
      required: true,
      index: true,
    },
    campus: {
      type: String,
      enum: [...USABILITY_CAMPUSES, null],
      default: null,
      index: true,
    },
    q1_suitability: { type: Number, required: true, min: 1, max: 5 },
    q2_learnability: { type: Number, required: true, min: 1, max: 5 },
    q3_operability: { type: Number, required: true, min: 1, max: 5 },
    q4_error_protection: { type: Number, required: true, min: 1, max: 5 },
    q5_interface_accessibility: { type: Number, required: true, min: 1, max: 5 },
    comments: {
      type: String,
      default: null,
      trim: true,
      maxlength: 500,
    },
    created_at: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    collection: "usability_surveys",
    versionKey: false,
  },
);

UsabilitySurveySchema.index({ created_at: -1, user_profile: 1, campus: 1 });

export const UsabilitySurvey =
  (mongoose.models.UsabilitySurvey as mongoose.Model<IUsabilitySurvey>) ||
  mongoose.model<IUsabilitySurvey>("UsabilitySurvey", UsabilitySurveySchema);
