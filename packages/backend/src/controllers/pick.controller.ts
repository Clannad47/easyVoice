import { NextFunction, Response, Request } from 'express'
import { validateEdge, validateLLM } from '../schema/generate'

export const pickSchema = (req: Request, res: Response, next: NextFunction) => {
  const { engine, useLLM } = req.body
  if (engine !== 'ming' && useLLM) {
    validateLLM(req, res, next)
  } else {
    validateEdge(req, res, next)
  }
}

