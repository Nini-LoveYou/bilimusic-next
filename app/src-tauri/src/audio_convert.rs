use std::{
    fs::{self, File},
    io::Cursor,
    path::Path,
};

use image::{GenericImageView, ImageFormat};
use lofty::{
    config::{ParseOptions, WriteOptions},
    file::{AudioFile, TaggedFileExt},
    picture::{MimeType, Picture, PictureType},
    probe::Probe,
    tag::{Accessor, Tag},
};
use mp3lame_encoder::{Bitrate, Builder, Encoder, FlushNoGap, InterleavedPcm, MonoPcm, Quality};
use symphonia::core::{
    codecs::audio::AudioDecoderOptions,
    errors::Error,
    formats::{FormatOptions, TrackType, probe::Hint},
    io::MediaSourceStream,
    meta::MetadataOptions,
};

pub const MP3_BITRATE_KBPS: u32 = 320;
const MP3_FALLBACK_SAMPLE_RATE: u32 = 44_100;
const MAX_COVER_SIDE: u32 = 1200;

pub fn transcode_to_mp3(input: &Path, output: &Path) -> Result<(), String> {
    let file = File::open(input).map_err(|error| format!("无法读取待转码音频：{error}"))?;
    let source = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(extension) = input.extension().and_then(|value| value.to_str()) {
        hint.with_extension(extension);
    }
    let mut format = symphonia::default::get_probe()
        .probe(
            &hint,
            source,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|error| format!("无法解析音频格式：{error}"))?;
    let track = format
        .default_track(TrackType::Audio)
        .ok_or_else(|| "音频文件里没有可解码的音轨。".to_string())?;
    let track_id = track.id;
    let parameters = track
        .codec_params
        .as_ref()
        .and_then(|value| value.audio())
        .ok_or_else(|| "音频文件缺少编码参数。".to_string())?;
    let mut decoder = symphonia::default::get_codecs()
        .make_audio_decoder(parameters, &AudioDecoderOptions::default())
        .map_err(|error| format!("无法创建音频解码器：{error}"))?;

    let mut sample_buffer: Vec<f32> = Vec::new();
    let mut downmixed: Vec<f32> = Vec::new();
    let mut pending: Vec<f32> = Vec::new();
    let mut pcm: Vec<i16> = Vec::new();
    let mut mp3_data: Vec<u8> = Vec::new();
    let mut encoder: Option<Encoder> = None;
    let mut output_channels = 0_u8;
    let mut source_rate = 0_u32;
    let mut output_rate = 0_u32;
    let mut needs_resample = false;

    loop {
        let packet = match format.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            Err(Error::IoError(error)) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(error) => return Err(format!("读取音频流失败：{error}")),
        };
        if packet.track_id != track_id {
            continue;
        }

        let decoded = match decoder.decode(&packet) {
            Ok(decoded) => decoded,
            Err(Error::DecodeError(_)) => continue,
            Err(Error::IoError(error)) if error.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(error) => return Err(format!("解码音频失败：{error}")),
        };
        if decoded.is_empty() {
            continue;
        }

        let spec = decoded.spec();
        let frame_channels = spec.channels().count().max(1);
        let frame_rate = spec.rate();
        if output_channels == 0 {
            output_channels = frame_channels.min(2) as u8;
            source_rate = frame_rate;
            output_rate = if mp3_sample_rate(frame_rate) {
                frame_rate
            } else {
                MP3_FALLBACK_SAMPLE_RATE
            };
            needs_resample = output_rate != source_rate;
            if !needs_resample {
                encoder = Some(build_encoder(output_channels, output_rate)?);
            }
        }

        sample_buffer.resize(decoded.samples_interleaved(), 0.0);
        decoded.copy_to_slice_interleaved(&mut sample_buffer);
        downmix(
            &sample_buffer,
            frame_channels,
            output_channels as usize,
            &mut downmixed,
        );

        if needs_resample {
            pending.extend_from_slice(&downmixed);
            continue;
        }

        pcm.clear();
        pcm.extend(downmixed.iter().map(|sample| sample_to_i16(*sample)));
        let encoder = encoder
            .as_mut()
            .ok_or_else(|| "MP3 编码器没有初始化。".to_string())?;
        encode_pcm(encoder, &pcm, output_channels, &mut mp3_data)?;
    }

    if output_channels == 0 {
        return Err("音频流为空，无法转码。".into());
    }

    if needs_resample {
        let resampled =
            resample_linear(&pending, output_channels as usize, source_rate, output_rate);
        pcm.clear();
        pcm.extend(resampled.iter().map(|sample| sample_to_i16(*sample)));
        let mut resample_encoder = build_encoder(output_channels, output_rate)?;
        encode_pcm(&mut resample_encoder, &pcm, output_channels, &mut mp3_data)?;
        flush_encoder(&mut resample_encoder, &mut mp3_data)?;
    } else if let Some(encoder) = encoder.as_mut() {
        flush_encoder(encoder, &mut mp3_data)?;
    }

    if mp3_data.is_empty() {
        return Err("MP3 编码结果为空。".into());
    }
    fs::write(output, mp3_data).map_err(|error| format!("无法写入 MP3 文件：{error}"))
}

pub fn square_cover_jpeg(data: &[u8]) -> Result<Vec<u8>, String> {
    let image =
        image::load_from_memory(data).map_err(|error| format!("无法解析封面图片：{error}"))?;
    let (width, height) = image.dimensions();
    if width == 0 || height == 0 {
        return Err("封面图片尺寸无效。".into());
    }
    let side = width.min(height);
    let left = (width - side) / 2;
    let top = (height - side) / 2;
    let cropped = image.crop_imm(left, top, side, side);
    let cover = if side > MAX_COVER_SIDE {
        cropped.resize(
            MAX_COVER_SIDE,
            MAX_COVER_SIDE,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        cropped
    };
    let mut output = Cursor::new(Vec::new());
    cover
        .to_rgb8()
        .write_to(&mut output, ImageFormat::Jpeg)
        .map_err(|error| format!("无法生成方形封面：{error}"))?;
    Ok(output.into_inner())
}

pub fn write_audio_tags(
    path: &Path,
    title: &str,
    artist: &str,
    album: Option<&str>,
    cover: Option<&[u8]>,
) -> Result<bool, String> {
    let mut tagged_file = Probe::open(path)
        .and_then(|probe| {
            probe
                .options(ParseOptions::new().read_cover_art(true))
                .read()
        })
        .map_err(|error| format!("读取音频标签失败：{error}"))?;
    let tag_type = tagged_file.primary_tag_type();
    if tagged_file.primary_tag_mut().is_none() {
        tagged_file.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged_file
        .primary_tag_mut()
        .ok_or_else(|| "这个音频文件不支持写入标签。".to_string())?;
    tag.set_title(title.to_owned());
    tag.set_artist(artist.to_owned());
    if let Some(album) = album.filter(|value| !value.trim().is_empty()) {
        tag.set_album(album.to_owned());
    }
    if let Some(data) = cover.filter(|value| !value.is_empty()) {
        tag.remove_picture_type(PictureType::CoverFront);
        tag.push_picture(
            Picture::unchecked(data.to_vec())
                .pic_type(PictureType::CoverFront)
                .mime_type(MimeType::Jpeg)
                .description("B站封面")
                .build(),
        );
    }
    tagged_file
        .save_to_path(path, WriteOptions::default())
        .map_err(|error| format!("写入音频标签失败：{error}"))?;
    Ok(cover.is_some_and(|value| !value.is_empty()))
}

fn build_encoder(channels: u8, sample_rate: u32) -> Result<Encoder, String> {
    let mut builder = Builder::new().ok_or_else(|| "无法初始化 MP3 编码器。".to_string())?;
    builder
        .set_num_channels(channels)
        .map_err(|error| format!("无法设置 MP3 声道数：{error}"))?;
    builder
        .set_sample_rate(sample_rate)
        .map_err(|error| format!("无法设置 MP3 采样率：{error}"))?;
    builder
        .set_brate(Bitrate::Kbps320)
        .map_err(|error| format!("无法设置 MP3 码率：{error}"))?;
    builder
        .set_quality(Quality::Best)
        .map_err(|error| format!("无法设置 MP3 编码质量：{error}"))?;
    builder
        .build()
        .map_err(|error| format!("无法创建 MP3 编码器：{error}"))
}

fn encode_pcm(
    encoder: &mut Encoder,
    samples: &[i16],
    channels: u8,
    output: &mut Vec<u8>,
) -> Result<(), String> {
    if samples.is_empty() {
        return Ok(());
    }
    let frames = samples.len() / channels as usize;
    output.reserve(mp3lame_encoder::max_required_buffer_size(frames));
    let result = if channels == 1 {
        encoder.encode_to_vec(MonoPcm(samples), output)
    } else {
        encoder.encode_to_vec(InterleavedPcm(samples), output)
    };
    result
        .map(|_| ())
        .map_err(|error| format!("MP3 编码失败：{error}"))
}

fn flush_encoder(encoder: &mut Encoder, output: &mut Vec<u8>) -> Result<(), String> {
    output.reserve(8 * 1024);
    encoder
        .flush_to_vec::<FlushNoGap>(output)
        .map(|_| ())
        .map_err(|error| format!("完成 MP3 编码失败：{error}"))
}

fn downmix(samples: &[f32], source_channels: usize, target_channels: usize, output: &mut Vec<f32>) {
    output.clear();
    if source_channels == 0 || target_channels == 0 {
        return;
    }
    let frames = samples.len() / source_channels;
    if source_channels == target_channels {
        output.extend_from_slice(&samples[..frames * source_channels]);
        return;
    }
    if target_channels == 1 {
        for frame in 0..frames {
            let mut sum = 0.0;
            for channel in 0..source_channels {
                sum += samples[frame * source_channels + channel];
            }
            output.push(sum / source_channels as f32);
        }
        return;
    }

    output.reserve(frames * 2);
    for frame in 0..frames {
        let mut left = 0.0;
        let mut right = 0.0;
        let mut left_count = 0.0;
        let mut right_count = 0.0;
        for channel in 0..source_channels {
            let sample = samples[frame * source_channels + channel];
            if channel % 2 == 0 {
                left += sample;
                left_count += 1.0;
            } else {
                right += sample;
                right_count += 1.0;
            }
        }
        output.push(if left_count > 0.0 {
            left / left_count
        } else {
            0.0
        });
        output.push(if right_count > 0.0 {
            right / right_count
        } else {
            left / left_count.max(1.0)
        });
    }
}

fn resample_linear(
    samples: &[f32],
    channels: usize,
    source_rate: u32,
    target_rate: u32,
) -> Vec<f32> {
    if channels == 0 || source_rate == 0 || target_rate == 0 || source_rate == target_rate {
        return samples.to_vec();
    }
    let frames = samples.len() / channels;
    if frames == 0 {
        return Vec::new();
    }
    let output_frames =
        ((frames as f64) * (target_rate as f64) / (source_rate as f64)).round() as usize;
    let mut output = Vec::with_capacity(output_frames * channels);
    let ratio = source_rate as f64 / target_rate as f64;
    for frame in 0..output_frames {
        let position = frame as f64 * ratio;
        let index = position.floor() as usize;
        let fraction = position - index as f64;
        let next = (index + 1).min(frames - 1);
        for channel in 0..channels {
            let a = samples[index * channels + channel] as f64;
            let b = samples[next * channels + channel] as f64;
            output.push((a + (b - a) * fraction) as f32);
        }
    }
    output
}

fn sample_to_i16(sample: f32) -> i16 {
    (sample.clamp(-1.0, 1.0) * i16::MAX as f32).round() as i16
}

fn mp3_sample_rate(rate: u32) -> bool {
    matches!(rate, 32_000 | 44_100 | 48_000)
}

#[cfg(test)]
mod tests {
    use std::{fs, io::Write, path::PathBuf};

    use image::{DynamicImage, GenericImageView, Rgb, RgbImage};
    use lofty::{
        file::{AudioFile, TaggedFileExt},
        probe::Probe,
        tag::Accessor,
    };

    use super::{square_cover_jpeg, transcode_to_mp3, write_audio_tags};

    fn test_directory() -> PathBuf {
        std::env::temp_dir().join(format!("bilimusic-next-audio-{}", uuid::Uuid::new_v4()))
    }

    fn write_test_wav(path: &PathBuf, sample_rate: u32, channels: u16, seconds: u32) {
        let frames = sample_rate * seconds;
        let data_size = frames * channels as u32 * 2;
        let mut bytes = Vec::with_capacity((44 + data_size) as usize);
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_size).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16_u32.to_le_bytes());
        bytes.extend_from_slice(&1_u16.to_le_bytes());
        bytes.extend_from_slice(&channels.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * channels as u32 * 2).to_le_bytes());
        bytes.extend_from_slice(&(channels * 2).to_le_bytes());
        bytes.extend_from_slice(&16_u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_size.to_le_bytes());
        for frame in 0..frames {
            let value = ((frame as f32 / sample_rate as f32 * 440.0 * std::f32::consts::TAU).sin()
                * 0.2
                * i16::MAX as f32) as i16;
            for _ in 0..channels {
                bytes.extend_from_slice(&value.to_le_bytes());
            }
        }
        let mut file = fs::File::create(path).unwrap();
        file.write_all(&bytes).unwrap();
    }

    #[test]
    fn crops_cover_to_centered_square() {
        let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(400, 300, Rgb([30, 90, 140])));
        let mut encoded = Vec::new();
        image
            .write_to(
                &mut std::io::Cursor::new(&mut encoded),
                image::ImageFormat::Jpeg,
            )
            .unwrap();
        let square = square_cover_jpeg(&encoded).unwrap();
        let decoded = image::load_from_memory(&square).unwrap();
        assert_eq!(decoded.dimensions(), (300, 300));
    }

    #[test]
    fn transcodes_wav_to_mp3_and_writes_tags() {
        let directory = test_directory();
        fs::create_dir_all(&directory).unwrap();
        let input = directory.join("tone.wav");
        let output = directory.join("tone.mp3");
        write_test_wav(&input, 44_100, 2, 1);

        transcode_to_mp3(&input, &output).unwrap();
        assert!(fs::metadata(&output).unwrap().len() > 8_000);

        let cover = square_cover_jpeg(&{
            let image = DynamicImage::ImageRgb8(RgbImage::from_pixel(320, 240, Rgb([90, 40, 120])));
            let mut encoded = Vec::new();
            image
                .write_to(
                    &mut std::io::Cursor::new(&mut encoded),
                    image::ImageFormat::Jpeg,
                )
                .unwrap();
            encoded
        })
        .unwrap();
        write_audio_tags(
            &output,
            "测试歌曲",
            "测试歌手",
            Some("测试专辑"),
            Some(&cover),
        )
        .unwrap();

        let tagged = Probe::open(&output).unwrap().read().unwrap();
        let tag = tagged.primary_tag().unwrap();
        assert_eq!(tag.title().as_deref(), Some("测试歌曲"));
        assert_eq!(tag.artist().as_deref(), Some("测试歌手"));
        assert_eq!(tag.pictures().len(), 1);
        assert!(tagged.properties().duration().as_secs_f64() > 0.5);

        fs::remove_dir_all(directory).unwrap();
    }
}
