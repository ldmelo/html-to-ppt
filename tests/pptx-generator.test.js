import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePptx } from '../extension/lib/pptx-generator.js';
import { readZipEntries } from './zip-reader-helper.js';

// Minimal valid 1x1 transparent PNG data URL
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function assertWellFormedXml(xml, label) {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'), `${label}: missing XML declaration`);
  const stack = [];
  const tagRe = /<\/?([a-zA-Z0-9:_-]+)(?:\s[^<>]*?)?(\/?)>/g;
  let m;
  while ((m = tagRe.exec(xml)) !== null) {
    const full = m[0];
    const name = m[1];
    const selfClose = m[2] === '/';
    if (full.startsWith('<?')) continue;
    if (full.startsWith('</')) {
      const top = stack.pop();
      assert.equal(top, name, `${label}: mismatched closing tag </${name}> expected </${top}>`);
    } else if (!selfClose) {
      stack.push(name);
    }
  }
  assert.equal(stack.length, 0, `${label}: unclosed tags ${stack.join(', ')}`);
}

test('generatePptx produces valid ECMA-376 OOXML package with actions, links, placeholders and deduplicated media', async () => {
  const deckData = {
    title: 'Apresentação Teste',
    aspectMode: '16:9',
    viewport: { width: 1280, height: 720 },
    slides: [
      {
        index: 1,
        background: { color: { hex: 'F8FAF9', alpha: 1 } },
        elements: [
          {
            type: 'shape',
            name: 'Card Destaque',
            x: 80,
            y: 120,
            width: 400,
            height: 220,
            fillColor: { hex: 'FFFFFF', alpha: 1 },
            borderRadius: 16,
            borders: {
              top: { width: 1, style: 'solid', color: { hex: 'E0E8E3', alpha: 1 } },
              right: { width: 1, style: 'solid', color: { hex: 'E0E8E3', alpha: 1 } },
              bottom: { width: 1, style: 'solid', color: { hex: 'E0E8E3', alpha: 1 } },
              left: { width: 4, style: 'solid', color: { hex: 'F37021', alpha: 1 } },
            },
            shadow: { offsetX: 0, offsetY: 10, blur: 28, spread: 0, color: { hex: '14241C', alpha: 0.08 } },
          },
          {
            type: 'shape',
            name: 'Badge Gradiente',
            x: 520,
            y: 120,
            width: 240,
            height: 80,
            linearGradient: {
              angleDeg: 135,
              stops: [
                { color: { hex: '006B3F', alpha: 1 }, pos: 0 },
                { color: { hex: 'F37021', alpha: 1 }, pos: 1 },
              ],
            },
            borderRadius: 10,
          },
          {
            type: 'shape',
            name: 'Glow Radial',
            x: 900,
            y: -100,
            width: 400,
            height: 400,
            isCircle: true,
            radialGradient: {
              stops: [
                { color: { hex: '006B3F', alpha: 0.08 }, pos: 0 },
                { color: { hex: '006B3F', alpha: 0 }, pos: 1 },
              ],
            },
          },
          {
            type: 'text',
            name: 'Titulo Card',
            x: 100,
            y: 140,
            width: 360,
            height: 80,
            textAlign: 'left',
            fontSize: 20,
            fontFamily: '"Inter", "Segoe UI", sans-serif',
            paragraphs: [
              {
                align: 'left',
                lineHeightRatio: 1.3,
                runs: [
                  { text: 'Recall médio: ', fontSize: 18, bold: false, color: { hex: '14241C', alpha: 1 } },
                  { text: '80%', fontSize: 28, bold: true, color: { hex: 'F37021', alpha: 1 } },
                ],
              },
            ],
          },
          {
            type: 'image-placeholder',
            name: 'Avatar Capa',
            x: 100,
            y: 400,
            width: 120,
            height: 120,
            isCircle: true,
          },
          {
            type: 'image-placeholder',
            name: 'Foto Retangular',
            x: 260,
            y: 400,
            width: 240,
            height: 160,
            borderRadius: 12,
          },
          {
            type: 'svg-icon',
            name: 'Icone Check',
            x: 520,
            y: 400,
            width: 24,
            height: 24,
            dataUrl: TINY_PNG,
          },
          // Control hit-areas
          { type: 'hit-area', name: 'Home', x: 500, y: 650, width: 36, height: 36, controlAction: 'firstslide' },
          { type: 'hit-area', name: 'Prev', x: 540, y: 650, width: 36, height: 36, controlAction: 'previousslide' },
          { type: 'hit-area', name: 'Next', x: 700, y: 650, width: 36, height: 36, controlAction: 'nextslide' },
          { type: 'hit-area', name: 'Exit', x: 750, y: 650, width: 36, height: 36, controlAction: 'endshow' },
          // Modal trigger linking to slide 2
          { type: 'hit-area', name: 'Abrir Modal', x: 520, y: 220, width: 180, height: 40, linkToSlide: 2 },
        ],
      },
      {
        index: 2,
        background: { color: { hex: 'F8FAF9', alpha: 1 } },
        elements: [
          {
            type: 'svg-icon',
            name: 'Icone Check Repetido',
            x: 100,
            y: 100,
            width: 24,
            height: 24,
            dataUrl: TINY_PNG, // same PNG -> must deduplicate
          },
          {
            type: 'hit-area',
            name: 'Fechar Modal',
            x: 900,
            y: 150,
            width: 34,
            height: 34,
            linkToSlide: 1,
          },
        ],
      },
    ],
  };

  const bytes = await generatePptx(deckData);
  const entries = await readZipEntries(bytes);
  const decoder = new TextDecoder();

  const required = [
    '[Content_Types].xml',
    '_rels/.rels',
    'docProps/core.xml',
    'docProps/app.xml',
    'ppt/presentation.xml',
    'ppt/_rels/presentation.xml.rels',
    'ppt/theme/theme1.xml',
    'ppt/slideMasters/slideMaster1.xml',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    'ppt/slideLayouts/slideLayout1.xml',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    'ppt/slides/slide1.xml',
    'ppt/slides/_rels/slide1.xml.rels',
    'ppt/slides/slide2.xml',
    'ppt/slides/_rels/slide2.xml.rels',
    'ppt/media/image1.png',
  ];
  for (const name of required) {
    assert.ok(entries.has(name), `Missing required entry ${name}`);
  }
  // Ensure deduplication: image2.png must NOT exist
  assert.equal(entries.has('ppt/media/image2.png'), false, 'Repeated PNG should be deduplicated');
  assert.equal(entries.get('ppt/media/image1.png').method, 0, 'PNG should be stored uncompressed');

  // Verify every XML entry is well-formed
  for (const [name, entry] of entries.entries()) {
    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      assertWellFormedXml(decoder.decode(entry.data), name);
    }
  }

  // Inspect slide 1 XML
  const s1Xml = decoder.decode(entries.get('ppt/slides/slide1.xml').data);
  const s1Rels = decoder.decode(entries.get('ppt/slides/_rels/slide1.xml.rels').data);
  const s2Rels = decoder.decode(entries.get('ppt/slides/_rels/slide2.xml.rels').data);

  // Placeholder text present twice
  const placeholderHits = (s1Xml.match(/inclua sua imagem aqui/g) || []).length;
  assert.equal(placeholderHits, 2);

  // Native control actions WITHOUT r:id
  for (const act of ['firstslide', 'previousslide', 'nextslide', 'endshow']) {
    const exact = `<a:hlinkClick action="ppaction://hlinkshowjump?jump=${act}"/>`;
    assert.ok(s1Xml.includes(exact), `Missing control action ${act} without r:id`);
  }

  // Modal jump WITH r:id pointing to slide2.xml
  const jumpMatch = s1Xml.match(/<a:hlinkClick r:id="(rId\d+)" action="ppaction:\/\/hlinksldjump"\/>/);
  assert.ok(jumpMatch, 'Missing modal hlinksldjump on slide 1');
  assert.ok(s1Rels.includes(`Id="${jumpMatch[1]}"`) && s1Rels.includes('Target="slide2.xml"'));

  // Close link back to slide1.xml on slide 2
  assert.ok(s2Rels.includes('Target="slide1.xml"'));

  // Strict unique cNvPr IDs per slide
  for (const sName of ['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml']) {
    const xml = decoder.decode(entries.get(sName).data);
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `Duplicate cNvPr IDs in ${sName}`);
  }

  // Verify strict spPr child order on <p:sp>: xfrm -> (prstGeom|custGeom) -> fill -> ln -> effectLst
  const spBlocks = [...s1Xml.matchAll(/<p:sp>[\s\S]*?<p:spPr>(.*?)<\/p:spPr>/g)].map((m) => m[1]);
  assert.ok(spBlocks.length >= 5);
  for (const block of spBlocks) {
    const iXfrm = block.indexOf('<a:xfrm>');
    const iPrst = block.indexOf('<a:prstGeom');
    const iCust = block.indexOf('<a:custGeom');
    const iGeom = iPrst >= 0 ? iPrst : iCust;
    const iLn = block.indexOf('<a:ln');
    const beforeLn = iLn >= 0 ? block.slice(0, iLn) : block;
    const fillCandidates = [
      beforeLn.indexOf('<a:solidFill>'),
      beforeLn.indexOf('<a:gradFill'),
      beforeLn.indexOf('<a:noFill/>'),
    ].filter((idx) => idx >= 0);
    const iFill = fillCandidates.length > 0 ? Math.min(...fillCandidates) : -1;
    const iEff = block.indexOf('<a:effectLst>');
    assert.ok(iXfrm >= 0 && iGeom > iXfrm && iFill > iGeom && iLn > iFill, `Invalid spPr order in: ${block}`);
    if (iEff >= 0) assert.ok(iEff > iLn, `effectLst must come after ln in: ${block}`);
  }

  // Verify asymmetric left border on rounded card emitted as custGeom with cubic Bezier arcs
  const leftBorderMatch = s1Xml.match(/<p:sp>[\s\S]*?name="Borda left"[\s\S]*?<\/p:sp>/);
  assert.ok(leftBorderMatch, 'Expected extra shape for asymmetric left border');
  assert.ok(leftBorderMatch[0].includes('<a:custGeom>'), 'Expected rounded asymmetric border to use custGeom');
  assert.ok(leftBorderMatch[0].includes('<a:cubicBezTo>'), 'Expected rounded asymmetric border to use cubicBezTo curves');

  // Verify radial gradient emitted
  assert.ok(s1Xml.includes('<a:path path="circle">'), 'Expected radial gradient circle path');
});

test('asymmetric border on sharp card (borderRadius 0) falls back to prstGeom rect', async () => {
  const bytes = await generatePptx({
    title: 'Sharp Border Test',
    aspectMode: '16:9',
    viewport: { width: 1280, height: 720 },
    slides: [
      {
        index: 1,
        background: { color: { hex: 'FFFFFF', alpha: 1 } },
        elements: [
          {
            type: 'shape',
            name: 'sharp-card',
            x: 40,
            y: 40,
            width: 300,
            height: 150,
            fillColor: { hex: 'F6FBF8', alpha: 1 },
            borders: {
              top: { width: 1, style: 'solid', color: { hex: 'CCE3D5', alpha: 1 } },
              right: { width: 1, style: 'solid', color: { hex: 'CCE3D5', alpha: 1 } },
              bottom: { width: 1, style: 'solid', color: { hex: 'CCE3D5', alpha: 1 } },
              left: { width: 6, style: 'solid', color: { hex: '079D56', alpha: 1 } },
            },
            borderRadius: 0,
          },
        ],
      },
    ],
  });

  const entries = readZipEntries(bytes);
  const s1Xml = new TextDecoder().decode(entries.get('ppt/slides/slide1.xml').data);
  const leftBorderMatch = s1Xml.match(/<p:sp>[\s\S]*?name="Borda left"[\s\S]*?<\/p:sp>/);
  assert.ok(leftBorderMatch, 'Expected extra shape for sharp asymmetric left border');
  assert.ok(leftBorderMatch[0].includes('<a:prstGeom prst="rect">'), 'Expected sharp asymmetric border to use rect');
  assert.equal(leftBorderMatch[0].includes('<a:custGeom>'), false);
});
